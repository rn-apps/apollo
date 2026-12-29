"""Tag proposals for staged files and tracks (F9.4), and accepting them (F9.5)."""

from __future__ import annotations

import asyncio
import os
import re
from collections.abc import Sequence
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import Any, Literal

from beets.library import Library
from pydantic import Field
from rn_forge.web import NotFound, ValidationFailed, WireModel, field_error

from apollo_api.index.actor import LibraryActor
from apollo_api.index.dto import track_out
from apollo_api.index.fields import FIELD_DESCRIPTORS
from apollo_api.platform.settings import Settings
from apollo_api.proposals.patterns import match, suggest, tokenize
from apollo_api.proposals.sources import exact_depth, from_infojson, from_path
from apollo_api.workflows.inbox import InboxFiles
from apollo_api.workflows.inbox_edit import STAGED_FIELDS
from apollo_api.workflows.plans import TagValue
from apollo_api.workflows.tracks import validate_changes

Source = Literal["filename", "infojson", "path"]
Confidence = Literal["high", "low"]
_TARGET = r"track:[1-9]\d*|inbox:.+"
_BAD_TARGET = "must be track:<id> or inbox:<path>"


class ProposalsIn(WireModel):
    """The files to propose tags for, and where to read them from."""

    targets: list[str] = Field(min_length=1, max_length=1000)
    sources: list[Source] = Field(min_length=1)
    pattern: str | None = None


class AcceptItemIn(WireModel):
    """One target and the values to write to it."""

    target: str
    changes: dict[str, TagValue] = Field(min_length=1)


class AcceptIn(WireModel):
    """Per-target values, all staged files or all tracks; a dry run by default."""

    items: list[AcceptItemIn] = Field(min_length=1, max_length=1000)
    dry_run: bool = True
    plan_token: str | None = None


class ProposedFieldOut(WireModel):
    """One field's current and proposed value."""

    field: str
    current: TagValue
    proposed: TagValue
    confidence: Confidence


class ProposalOut(WireModel):
    """What one source proposes for one target, or why it proposes nothing."""

    target: str
    path: str
    source: str
    fields: list[ProposedFieldOut]
    error: str | None


class PatternOut(WireModel):
    """A suggested filename pattern and how many of the files it fits."""

    pattern: str
    fits: int


class ProposalsOut(WireModel):
    """One item per target and source, with the suggested patterns."""

    items: list[ProposalOut]
    patterns: list[PatternOut]
    pattern: str | None


@dataclass(frozen=True, slots=True)
class _Target:
    """One target as read; `audio` and `current` are set unless `error` is."""

    target: str
    path: str
    staged: bool
    audio: Path | None = None
    current: dict[str, Any] | None = None
    error: str | None = None


def _read_tracks(lib: Library, targets: Sequence[str]) -> list[_Target]:
    read: list[_Target] = []
    for target in targets:
        item = lib.get_item(int(target.removeprefix("track:")))
        if item is None:
            read.append(_Target(target, "", False, error="not found"))
            continue
        path = str(item.filepath)
        if not os.path.isfile(path):
            read.append(_Target(target, path, False, error="cannot be read"))
            continue
        current = track_out(item).model_dump(by_alias=False)
        read.append(_Target(target, path, False, Path(path), current))
    return read


def _read_staged(inbox: InboxFiles, targets: Sequence[str]) -> list[_Target]:
    read: list[_Target] = []
    for target in targets:
        path = target.removeprefix("inbox:")
        try:
            file = inbox.get(path)
            audio = inbox.resolve(path)
        except NotFound, FileNotFoundError:
            read.append(_Target(target, path, True, error="not found"))
            continue
        if file.error:
            read.append(_Target(target, path, True, error="cannot be read"))
            continue
        current = file.model_dump(by_alias=False)
        read.append(_Target(target, path, True, audio, current))
    return read


def _values(
    source: Source,
    target: _Target,
    audio: Path,
    tokens: Sequence[str],
    settings: Settings,
) -> tuple[dict[str, TagValue], Confidence]:
    """Return one source's values and confidence; raise `ValueError` if it has none."""
    match source:
        case "filename":
            return match(tokens, audio.stem), "high"
        case "infojson":
            return from_infojson(audio), "low"
        case "path":
            root = settings.inbox_path if target.staged else settings.library_root
            resolved, root = audio.resolve(), root.resolve()
            # A staged file is already inside the inbox: `InboxFiles.resolve`.
            if not resolved.is_relative_to(root):
                raise ValueError("outside the library")
            relative = resolved.relative_to(root)
            values = from_path(relative)
            exact = not target.staged and exact_depth(relative)
            return values, "high" if exact else "low"


def _propose_one(
    source: Source, target: _Target, tokens: Sequence[str], settings: Settings
) -> ProposalOut:
    fields: list[ProposedFieldOut] = []
    error = target.error
    if target.audio is not None and target.current is not None:
        try:
            values, confidence = _values(source, target, target.audio, tokens, settings)
        except ValueError as exc:
            error = str(exc)
        else:
            if target.staged:
                values.pop("mood", None)
            fields = [
                ProposedFieldOut(
                    field=name,
                    current=target.current.get(name),
                    proposed=value,
                    confidence=confidence,
                )
                for name, value in values.items()
                if value != target.current.get(name)
            ]
    return ProposalOut(
        target=target.target,
        path=target.path,
        source=source,
        fields=fields,
        error=error,
    )


async def propose(
    body: ProposalsIn,
    *,
    inbox: InboxFiles,
    library: LibraryActor,
    settings: Settings,
) -> ProposalsOut:
    """Answer each target's proposed values from each source asked for."""
    errors = [
        field_error(("targets", i), _BAD_TARGET)
        for i, target in enumerate(body.targets)
        if not re.fullmatch(_TARGET, target)
    ]
    if errors:
        raise ValidationFailed("{} invalid field(s)", len(errors), errors=errors)
    targets = list(dict.fromkeys(body.targets))
    sources = list(dict.fromkeys(body.sources))
    tracks = [t for t in targets if t.startswith("track:")]
    staged = [t for t in targets if t.startswith("inbox:")]
    found = await library.run(partial(_read_tracks, targets=tracks))
    found += await asyncio.to_thread(_read_staged, inbox, staged)
    by_target = {t.target: t for t in found}
    read = [by_target[t] for t in targets]

    patterns: list[PatternOut] = []
    pattern: str | None = None
    tokens: list[str] = []
    if "filename" in sources:
        ranked = suggest([t.audio.stem for t in read if t.audio is not None])
        patterns = [PatternOut(pattern=p, fits=fits) for p, fits in ranked]
        pattern = body.pattern or ranked[0][0]
        try:
            tokens = tokenize(pattern)
        except ValueError as exc:
            message = str(exc)
            raise ValidationFailed(
                "{}", message, errors=[field_error(("pattern",), message)]
            ) from exc

    items = await asyncio.to_thread(
        lambda: [
            _propose_one(source, target, tokens, settings)
            for target in read
            for source in sources
        ]
    )
    return ProposalsOut(items=items, patterns=patterns, pattern=pattern)


def _invalid(errors: list[dict[str, str]]) -> ValidationFailed:
    return ValidationFailed("{} invalid field(s)", len(errors), errors=errors)


def split_accept(
    body: AcceptIn,
) -> tuple[Literal["inbox", "track"], list[tuple[str, dict[str, TagValue]]]]:
    """Return the targets' one kind and each target with its changes."""
    errors = [
        field_error(("items", i, "target"), _BAD_TARGET)
        for i, item in enumerate(body.items)
        if not re.fullmatch(_TARGET, item.target)
    ]
    if errors:
        raise _invalid(errors)
    kinds = {item.target.partition(":")[0] for item in body.items}
    if len(kinds) > 1:
        message = "targets must all be inbox files or all tracks"
        raise _invalid([field_error(("items",), message)])
    kind: Literal["inbox", "track"] = "inbox" if "inbox" in kinds else "track"
    descriptors = STAGED_FIELDS if kind == "inbox" else FIELD_DESCRIPTORS
    seen: set[str] = set()
    for i, item in enumerate(body.items):
        if item.target in seen:
            errors.append(field_error(("items", i, "target"), "is repeated"))
        seen.add(item.target)
        errors += [
            {**error, "pointer": f"/items/{i}{error['pointer']}"}
            for error in validate_changes(item.changes, descriptors)
        ]
    if errors:
        raise _invalid(errors)
    return kind, [(item.target, item.changes) for item in body.items]

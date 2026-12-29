"""The staged files in the inbox, read from their tags (F8.1)."""

from __future__ import annotations

import os
import re
import threading
import unicodedata
from collections.abc import Sequence
from pathlib import Path
from typing import Any, get_args

from beets.library import Item
from beets.util import bytestring_path
from mediafile import MediaFile
from pydantic import Field
from rn_forge.commons import AppException
from rn_forge.commons.fs.paths import PathUtils
from rn_forge.web import NotFound, Page, ValidationFailed, WireModel

from apollo_api.index.dto import read_values
from apollo_api.index.fields import FIELD_DESCRIPTORS
from apollo_api.index.scan import AUDIO_EXT, audio_paths
from apollo_api.media.clean import inspect_tags
from apollo_api.media.sidecar import read_sidecar
from apollo_api.validation.check import (
    REQUIRED_TAGS,
    CheckOut,
    CheckState,
    RequiredTag,
    check_tags,
    leftover_keys,
    unreadable,
)


class InboxFileOut(WireModel):
    """One staged file as the inbox list shows it."""

    path: str
    name: str
    title: str | None = None
    artist: str | None = None
    album: str | None = None
    albumartist: str | None = None
    genres: list[str] = Field(default_factory=list)
    composers: list[str] = Field(default_factory=list)
    language: str | None = None
    year: int | None = None
    format: str | None = None
    length: float | None = None
    bitrate: int | None = None
    filesize: int
    has_artwork: bool = False
    mtime: float
    error: str | None = None
    check: CheckOut
    source: str | None = None
    job_id: str | None = None


class InboxDetailOut(InboxFileOut):
    """One staged file with every editable tag."""

    lyricists: list[str] = Field(default_factory=list)
    labels: list[str] = Field(default_factory=list)
    track: int | None = None
    tracktotal: int | None = None
    disc: int | None = None
    disctotal: int | None = None
    comp: bool = False
    grouping: str | None = None
    mood: str | None = None
    legacy_id: str | None = None


class InboxPage(Page[InboxFileOut]):
    """A page of staged files, with the check counts of the whole inbox."""

    states: dict[CheckState, int]
    missing: dict[RequiredTag, int]


def read_tags(path: Path) -> dict[str, Any]:
    """Read a file's tag values and audio properties; raise when it cannot be read."""
    item: Any = Item.from_path(bytestring_path(str(path)))
    values: dict[str, Any] = {}
    for field in FIELD_DESCRIPTORS:
        if field.kind == "list":
            values[field.name] = read_values(item, field.name)
        elif field.kind == "boolean":
            values[field.name] = bool(item.get(field.name))
        else:
            values[field.name] = item.get(field.name) or None
    for name in ("length", "bitrate", "format"):
        values[name] = item.get(name) or None
    return values


def _read(path: Path, relative: str, stat: os.stat_result) -> InboxDetailOut:
    """Project one file, or describe why it cannot be read."""
    base: dict[str, Any] = {
        "path": relative,
        "name": path.name,
        "filesize": stat.st_size,
        "mtime": stat.st_mtime,
    }
    info = read_sidecar(path)
    for name, key in (("source", "webpage_url"), ("job_id", "apollo_job_id")):
        if isinstance(value := info.get(key), str):
            base[name] = value
    try:
        values = read_tags(path)
        has_artwork = bool(MediaFile(str(path)).images)  # pyright: ignore[reportUnknownMemberType, reportUnknownArgumentType]
        report = inspect_tags(path)
    except Exception as exc:  # noqa: BLE001  # beets exposes codec-specific exception classes
        reason = str(getattr(exc, "reason", exc))
        error = reason.removeprefix(f"{path}: ").replace(str(path), relative)
        return InboxDetailOut.model_validate(
            {**base, "error": error, "check": unreadable()}
        )
    check = check_tags(values, leftover_keys(report))
    return InboxDetailOut.model_validate(
        {**base, **values, "has_artwork": has_artwork, "check": check}
    )


class InboxFiles:
    """The inbox's files, each read once until it changes."""

    def __init__(self, root: Path) -> None:
        """Keep the inbox root and an empty set of projections."""
        self._root = root.resolve()
        self._kept: dict[Path, tuple[int, int, InboxDetailOut]] = {}
        self._lock = threading.Lock()

    def _project(self, path: Path) -> InboxDetailOut:
        stat = path.stat()
        kept = self._kept.get(path)
        if kept is not None and kept[:2] == (stat.st_mtime_ns, stat.st_size):
            return kept[2]
        out = _read(path, path.relative_to(self._root).as_posix(), stat)
        self._kept[path] = (stat.st_mtime_ns, stat.st_size, out)
        return out

    def all(self) -> list[InboxDetailOut]:
        """Return every audio file in the inbox, in path order."""
        with self._lock:
            files: dict[Path, InboxDetailOut] = {}
            for path in audio_paths(self._root):
                if not path.resolve().is_relative_to(self._root):
                    continue
                try:
                    files[path] = self._project(path)
                except FileNotFoundError:
                    continue
            self._kept = {path: self._kept[path] for path in files}
            return list(files.values())

    def resolve(self, path: str) -> Path:
        """Return the audio file at `path` inside the inbox, or raise `NotFound`."""
        try:
            resolved = PathUtils.assert_within(self._root, self._root / path)
        except (AppException, ValueError) as exc:
            raise NotFound("inbox file {} not found", path) from exc
        if not resolved.is_file() or resolved.suffix.lower() not in AUDIO_EXT:
            raise NotFound("inbox file {} not found", path)
        return resolved

    def get(self, path: str) -> InboxDetailOut:
        """Return the one file at `path` inside the inbox."""
        with self._lock:
            return self._project(self.resolve(path))


def _fold(text: str) -> str:
    return unicodedata.normalize("NFC", text).casefold()


# The web's `PLAIN_TOKEN` splits `q` the same way.
_TERM = re.compile(
    r"(?<!\S)(title|artist|album|albumartist|genres|year):"
    r"""(?:'([^']*)'|"((?:\\.|[^"\\])*)"|(\S+))(?!\S)"""
)
_YEARS = re.compile(r"(\d+)|(\d*)\.\.(\d*)")


def _parse(q: str) -> tuple[list[tuple[str, str]], list[str]]:
    """Split `q` into its field terms and its folded words; it never fails."""
    terms: list[tuple[str, str]] = []
    for match in _TERM.finditer(q):
        field, single, double, bare = match.groups()
        if single is not None:
            value = single
        elif double is not None:
            value = re.sub(r'\\(["\\])', r"\1", double)
        else:
            value = bare
        # The web writes `\:` for a literal backslash before a colon.
        terms.append((field, value.replace("\\:", ":")))
    return terms, _fold(_TERM.sub(" ", q)).split()


def _in_years(year: int | None, value: str) -> bool:
    match = _YEARS.fullmatch(value)
    if year is None or match is None:
        return False
    exact, first, last = match.groups()
    if exact:
        return year == int(exact)
    return (not first or year >= int(first)) and (not last or year <= int(last))


def _has(row: InboxDetailOut, field: str, value: str) -> bool:
    if field == "year":
        return _in_years(row.year, value)
    tag = getattr(row, field)
    entries: list[Any] = tag if isinstance(tag, list) else [tag]  # pyright: ignore[reportUnknownVariableType]
    needle = _fold(value)
    return any(needle in _fold(str(entry)) for entry in entries if entry)


def _matches(
    row: InboxDetailOut, terms: Sequence[tuple[str, str]], words: Sequence[str]
) -> bool:
    texts = [_fold(t) for t in (row.name, row.title, row.artist, row.album) if t]
    return all(any(word in text for text in texts) for word in words) and all(
        _has(row, field, value) for field, value in terms
    )


def _sort_value(value: Any) -> Any:
    if isinstance(value, str):
        return value.casefold()
    if isinstance(value, list):
        return tuple(str(entry).casefold() for entry in value)  # pyright: ignore[reportUnknownVariableType, reportUnknownArgumentType]
    return value


def count_checks(
    files: Sequence[InboxFileOut],
) -> tuple[dict[CheckState, int], dict[RequiredTag, int]]:
    """Count the files in each state and the files lacking each required tag."""
    states: dict[CheckState, int] = dict.fromkeys(get_args(CheckState), 0)
    missing: dict[RequiredTag, int] = dict.fromkeys(REQUIRED_TAGS, 0)
    for row in files:
        states[row.check.state] += 1
        for tag in row.check.missing:
            missing[tag] += 1
    return states, missing


def list_inbox(
    files: Sequence[InboxDetailOut],
    *,
    q: str,
    sort: str | None,
    state: CheckState | None = None,
    missing: RequiredTag | None = None,
) -> list[InboxDetailOut]:
    """Filter the files by words, field terms and check, then sort them by one field."""
    terms, words = _parse(q)
    rows = [
        row
        for row in files
        if _matches(row, terms, words)
        and (state is None or row.check.state == state)
        and (missing is None or missing in row.check.missing)
    ]
    if sort is None:
        return rows
    wire = {
        f.alias or name: name
        for name, f in InboxFileOut.model_fields.items()
        if name != "check"  # A check has no order.
    }
    field = wire.get(sort[:-1])
    if field is None or sort[-1] not in "+-":
        raise ValidationFailed("sort {} is not a field followed by + or -", sort)
    present = [row for row in rows if getattr(row, field) not in (None, [])]
    absent = [row for row in rows if getattr(row, field) in (None, [])]
    present.sort(
        key=lambda row: _sort_value(getattr(row, field)),
        reverse=sort.endswith("-"),
    )
    return present + absent

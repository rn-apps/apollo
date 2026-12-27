"""Plan where each selected staged file would go in the library, or why not."""

from __future__ import annotations

import asyncio
import os
from collections.abc import Sequence
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import Final, Literal

from beets.library import Library
from rn_forge.web import WireModel

from apollo_api.index.actor import LibraryActor
from apollo_api.index.fields import FIELD_DESCRIPTORS
from apollo_api.index.staged import staged_destination
from apollo_api.validation.check import RequiredTag
from apollo_api.workflows.inbox import InboxDetailOut, InboxFiles
from apollo_api.workflows.inbox_edit import InboxScope, scope_files
from apollo_api.workflows.plans import TargetState

_LABELS: Final = {d.name: d.label for d in FIELD_DESCRIPTORS}


class PromoteIn(InboxScope):
    """A promotion of selected staged files; only a dry run is offered."""

    dry_run: Literal[True] = True


class PromoteReasonOut(WireModel):
    """Why a staged file cannot be promoted."""

    code: Literal[
        "missing-tag", "unreadable", "destination-exists", "destination-taken"
    ]
    field: RequiredTag | None = None
    message: str


class PromoteItemOut(WireModel):
    """One staged file's place in the library, or why it has none."""

    target: str
    path: str
    state: Literal["ready", "blocked"]
    destination: str | None
    reasons: list[PromoteReasonOut]


class PromotePlanOut(WireModel):
    """A dry run's plan of every selected file, in the order given."""

    items: list[PromoteItemOut]
    ready: int
    blocked: int
    plan_token: str


@dataclass(frozen=True, slots=True)
class Promotion:
    """A planned file: its item, absolute source, state and absolute destination."""

    item: PromoteItemOut
    source: Path
    mtime_ns: int
    destination: Path | None


def states(promotions: Sequence[Promotion]) -> list[TargetState]:
    """Return the file state of each ready file, as the plan token covers it."""
    return [
        TargetState(0, p.item.path, p.mtime_ns, str(p.destination))
        for p in promotions
        if p.item.state == "ready"
    ]


def _refusals(file: InboxDetailOut) -> list[PromoteReasonOut]:
    """Return the reasons the file's own check gives."""
    if file.check.state == "unreadable":
        return [
            PromoteReasonOut(code="unreadable", message="the file cannot be read"),
        ]
    return [
        PromoteReasonOut(
            code="missing-tag", field=tag, message=f"{_LABELS[tag]} is missing"
        )
        for tag in file.check.missing
    ]


def _read(
    inbox: InboxFiles, paths: Sequence[str]
) -> list[tuple[InboxDetailOut, Path, int]]:
    """Return each selected file with its absolute path and modification time."""
    found: list[tuple[InboxDetailOut, Path, int]] = []
    for file in scope_files(inbox, paths):
        source = inbox.resolve(file.path)
        found.append((file, source, os.stat(source).st_mtime_ns))
    return found


def _destinations(
    lib: Library, sources: Sequence[Path]
) -> tuple[Path, dict[Path, Path]]:
    """Return the library root and each source's absolute destination, on the actor."""
    root = Path(os.fsdecode(lib.directory))
    return root, {source: root / staged_destination(lib, source) for source in sources}


def _assemble(
    files: Sequence[tuple[InboxDetailOut, Path, int]],
    destinations: dict[Path, Path],
    root: Path,
) -> list[Promotion]:
    """Give each file its state, refusing destinations that are occupied."""
    taken: set[str] = set()
    plan: list[Promotion] = []
    for file, source, mtime_ns in files:
        reasons = _refusals(file)
        destination = destinations.get(source)
        relative: str | None = None
        if destination is not None:
            relative = destination.relative_to(root).as_posix()
            key = str(destination).casefold()
            if destination.exists():
                reasons.append(
                    PromoteReasonOut(
                        code="destination-exists",
                        message=f"{relative} already exists in the library",
                    )
                )
            elif key in taken:
                reasons.append(
                    PromoteReasonOut(
                        code="destination-taken",
                        message=f"another file in this selection goes to {relative}",
                    )
                )
            else:
                taken.add(key)
        item = PromoteItemOut(
            target=f"inbox:{file.path}",
            path=file.path,
            state="blocked" if reasons else "ready",
            destination=relative,
            reasons=reasons,
        )
        plan.append(Promotion(item, source, mtime_ns, destination))
    return plan


async def plan_promotion(
    library: LibraryActor, inbox: InboxFiles, paths: Sequence[str]
) -> list[Promotion]:
    """Plan the promotion of the staged files at `paths`, changing nothing."""
    files = await asyncio.to_thread(_read, inbox, paths)
    sources = [source for file, source, _ in files if not _refusals(file)]
    root, destinations = await library.run(partial(_destinations, sources=sources))
    return await asyncio.to_thread(_assemble, files, destinations, root)

"""Plan where each selected staged file would go in the library, and move it there."""

from __future__ import annotations

import asyncio
import os
import shutil
import tempfile
from collections.abc import Sequence
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import Final, Literal

from beets.library import Library
from rn_forge.commons import AppLogger
from rn_forge.commons.fs.paths import PathUtils
from rn_forge.web import WireModel

from apollo_api.apple.music import MusicApp
from apollo_api.index.actor import LibraryActor
from apollo_api.index.fields import FIELD_DESCRIPTORS
from apollo_api.index.mutations import remove_item
from apollo_api.index.scan import add_item
from apollo_api.index.staged import staged_destination
from apollo_api.platform.errors import PlanStaleError
from apollo_api.platform.settings import Settings
from apollo_api.validation.check import RequiredTag
from apollo_api.workflows.inbox import InboxDetailOut, InboxFiles
from apollo_api.workflows.inbox_edit import InboxScope, scope_files
from apollo_api.workflows.plans import TargetState

_LABELS: Final = {d.name: d.label for d in FIELD_DESCRIPTORS}
_LOG = AppLogger.get_logger("apollo.promote")


class PromoteIn(InboxScope):
    """A promotion of selected staged files: its dry run, or its apply."""

    dry_run: bool = True
    plan_token: str | None = None
    add_to_music: bool = False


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


@dataclass(frozen=True, slots=True)
class Promoted:
    """A promoted file: its index item, and its Music.app id when it was added."""

    item_id: int
    music_id: str | None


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


def _require_unchanged(source: Path, mtime_ns: int) -> None:
    """Raise `PlanStaleError` when the source is not the file that was planned."""
    if source.stat().st_mtime_ns != mtime_ns:
        raise PlanStaleError("{} changed since the plan", source.name)


def _sync(path: Path) -> None:
    """Flush a file, or a folder's entries, to disk."""
    descriptor = os.open(path, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def _forget(music: MusicApp, music_id: str) -> None:
    """Remove a rolled back promotion's Music.app track, logging a failure."""
    try:
        music.remove(music_id)
    except Exception as exc:  # noqa: BLE001 - the rest of the rollback must run
        _LOG.warning("music track not removed | id={} | error={}", music_id, str(exc))


def promote_file(
    lib: Library,
    source: Path,
    destination: Path,
    mtime_ns: int,
    *,
    settings: Settings,
    music: MusicApp | None = None,
) -> Promoted:
    """Move a planned file into the library and index it, on the actor.

    With `music`, the library copy is also added to Music.app.
    """
    PathUtils.assert_within(settings.inbox_path, source)
    PathUtils.assert_within(settings.library_root, destination)
    _require_unchanged(source, mtime_ns)
    made = [folder for folder in destination.parents if not folder.exists()]
    temporary: Path | None = None
    published = False
    item_id: int | None = None
    music_id: str | None = None
    try:
        destination.parent.mkdir(parents=True, exist_ok=True)
        # A short name: the destination's may already be as long as a name can be.
        descriptor, name = tempfile.mkstemp(
            dir=destination.parent, prefix=".promote-", suffix=".tmp"
        )
        os.close(descriptor)
        temporary = Path(name)
        shutil.copy2(source, temporary)
        _sync(temporary)
        PathUtils.move_no_clobber(temporary, destination)
        published = True
        for folder in (destination.parent, *(folder.parent for folder in made)):
            _sync(folder)
        item_id = add_item(lib, destination)
        if music is not None:
            music_id = music.add(destination)
        _require_unchanged(source, mtime_ns)
        source.unlink()
    except Exception:
        # With the source gone, the library copy may be the only one.
        kept = published and not source.exists()
        if kept and item_id is not None:
            return Promoted(item_id, music_id)
        if music is not None and music_id is not None:
            _forget(music, music_id)
        if item_id is not None:
            remove_item(lib, item_id)
        if published and not kept:
            destination.unlink(missing_ok=True)
        if temporary is not None:
            temporary.unlink(missing_ok=True)
        if made:
            PathUtils.prune_empty_parents(destination.parent, made[-1].parent)
        raise
    # Outside the rollback: the library copy is now the only one.
    try:
        PathUtils.prune_empty_parents(source.parent, settings.inbox_path)
    except OSError as exc:
        _LOG.warning(
            "inbox folder not pruned | path={} | error={}", source.parent, str(exc)
        )
    return Promoted(item_id, music_id)

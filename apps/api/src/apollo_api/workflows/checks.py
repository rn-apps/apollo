"""Fill the `track_check` cache from the files of indexed tracks (F11.1)."""

from __future__ import annotations

import asyncio
import os
from collections.abc import Iterable, Sequence
from datetime import datetime
from functools import partial
from pathlib import Path
from typing import Final, NamedTuple

from beets.library import Library
from rn_forge.commons import AppLogger, Succeeded, Task, TaskPool
from rn_forge.commons.runtime.commands import CommandRunner
from rn_forge.sqlalchemy.jobs import JobContext
from rn_forge.web import WireModel
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.index.actor import LibraryActor
from apollo_api.index.dto import TrackOut
from apollo_api.platform.models import utcnow
from apollo_api.platform.settings import Settings
from apollo_api.validation.library import (
    RULES,
    FileResult,
    Rule,
    TrackCheckOut,
    evaluate,
    rules_of,
)
from apollo_api.validation.models import TrackCheck
from apollo_api.workflows.scope import items_by_id

BATCH: Final = 50
WORKERS: Final = 8
_LOG = AppLogger.get_logger("apollo.checks")


class _Target(NamedTuple):
    """One track to check, read on the actor."""

    item_id: int
    path: Path
    destination: Path


def _targets(lib: Library, ids: Sequence[int] | None) -> list[_Target]:
    """Return the tracks to check, on the actor."""
    items = lib.items() if ids is None else items_by_id(lib, ids)
    return [
        _Target(item.id, item.filepath, Path(os.fsdecode(item.destination())))
        for item in items
        if item.id is not None
    ]


def _root(settings: Settings) -> Path:
    return settings.library_root.expanduser().resolve()


def _mtime(path: Path) -> float | None:
    try:
        return path.stat().st_mtime
    except OSError:
        return None


def _changed(
    targets: list[_Target], cached: dict[int, tuple[str, float | None]]
) -> list[_Target]:
    """Return the targets with no row, or a row for another path or mtime."""
    return [
        t for t in targets if cached.get(t.item_id) != (str(t.path), _mtime(t.path))
    ]


def _evaluate_all(
    targets: Sequence[_Target], root: Path, runner: CommandRunner
) -> list[tuple[_Target, FileResult]]:
    with TaskPool[Task](max_workers=WORKERS) as pool:
        results = pool.map_settled(
            lambda t: evaluate(t.path, t.destination, root, runner), targets
        )
    return [
        (target, result.value)
        for target, result in zip(targets, results, strict=True)
        if isinstance(result, Succeeded)
    ]


def _row(target: _Target, result: FileResult) -> TrackCheck:
    check = result.check
    broken = {"file_missing", "audio_probe"} & set(check.failed_checks)
    return TrackCheck(
        item_id=target.item_id,
        path=str(target.path),
        mtime=result.mtime,
        failed_checks=list(check.failed_checks),
        check=check.model_dump(mode="json"),
        quality_error=check.error if broken else None,
        checked_at=utcnow(),
    )


def _store(lib: Library, done: Sequence[tuple[_Target, FileResult]]) -> None:
    """Keep the file facts the track list reads on the items, on the actor."""
    for target, result in done:
        item = lib.get_item(target.item_id)
        if item is None:
            continue
        item["apollo_file_missing"] = int("file_missing" in result.check.failed_checks)
        item["apollo_has_art"] = int(result.has_art)
        item["apollo_filesize"] = result.filesize
        item.store()


async def _drop_orphans(
    sessions: async_sessionmaker[AsyncSession], library: LibraryActor
) -> None:
    """Delete the rows of tracks that left the index."""
    known = await library.run(lambda lib: {item.id for item in lib.items()})
    async with sessions() as session:
        cached = await session.scalars(select(TrackCheck.item_id))
        orphans = [item_id for item_id in cached if item_id not in known]
        for start in range(0, len(orphans), BATCH):
            batch = orphans[start : start + BATCH]
            await session.execute(
                delete(TrackCheck).where(TrackCheck.item_id.in_(batch))
            )
        await session.commit()


async def _drop_gone(
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    ids: Sequence[int],
) -> None:
    """Delete the rows of those ids that left the index."""
    known = await library.run(lambda lib: {i.id for i in items_by_id(lib, ids)})
    gone = [item_id for item_id in ids if item_id not in known]
    if not gone:
        return
    async with sessions() as session:
        await session.execute(delete(TrackCheck).where(TrackCheck.item_id.in_(gone)))
        await session.commit()


async def check_tracks(
    ids: Sequence[int] | None,
    *,
    stale_only: bool,
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    runner: CommandRunner,
    settings: Settings,
    ctx: JobContext | None = None,
) -> int:
    """Check the tracks, all when `ids` is None, and cache the results; return the count.

    With `stale_only` and no `ids`, only changed files are checked.
    """
    targets = await library.run(partial(_targets, ids=ids))
    if stale_only and ids is None:
        async with sessions() as session:
            rows = await session.execute(
                select(TrackCheck.item_id, TrackCheck.path, TrackCheck.mtime)
            )
            cached = {item_id: (path, mtime) for item_id, path, mtime in rows}
        targets = await asyncio.to_thread(_changed, targets, cached)
    root = _root(settings)
    total = len(targets)
    written = 0
    for start in range(0, total, BATCH):
        if ctx is not None:
            await ctx.checkpoint()
        batch = targets[start : start + BATCH]
        done = await asyncio.to_thread(_evaluate_all, batch, root, runner)
        async with sessions() as session:
            for target, result in done:
                await session.merge(_row(target, result))
            await session.commit()
        await library.run(partial(_store, done=done))
        written += len(done)
        if ctx is not None:
            checked = start + len(batch)
            await ctx.progress(checked, total, f"Checking {checked:,} of {total:,}")
    if ids is None:
        await _drop_orphans(sessions, library)
    return written


async def recheck(
    ids: Iterable[int],
    *,
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    runner: CommandRunner,
    settings: Settings,
) -> None:
    """Check the tracks a change touched and save the results; never raise."""
    wanted = sorted(set(ids))
    if not wanted:
        return
    try:
        await check_tracks(
            wanted,
            stale_only=False,
            sessions=sessions,
            library=library,
            runner=runner,
            settings=settings,
        )
        await _drop_gone(sessions, library, wanted)
    except Exception as exc:  # noqa: BLE001  # the change already stands
        _LOG.warning("recheck failed | tracks={} | error={}", len(wanted), str(exc))


async def check_one(
    item_id: int,
    *,
    library: LibraryActor,
    runner: CommandRunner,
    settings: Settings,
) -> TrackCheckOut | None:
    """Check one track now without caching it; `None` when the id is unknown."""
    targets = await library.run(partial(_targets, ids=[item_id]))
    if not targets:
        return None
    target = targets[0]
    result = await asyncio.to_thread(
        evaluate, target.path, target.destination, _root(settings), runner
    )
    return result.check


class ErrorOut(WireModel):
    """A failing track, its cached check and the rules it breaks."""

    track: TrackOut
    check: TrackCheckOut
    rules: list[Rule]


class ErrorSummaryOut(WireModel):
    """Counts over the cached checks."""

    total: int
    rules: dict[str, int]  # every rule, 0 included
    checked: int
    stale: int
    checked_at: datetime | None


async def failing(
    sessions: async_sessionmaker[AsyncSession],
) -> dict[int, TrackCheckOut]:
    """Return the cached check of every failing track, by item id."""
    async with sessions() as session:
        rows = await session.execute(
            select(TrackCheck.item_id, TrackCheck.check).where(
                func.json_array_length(TrackCheck.failed_checks) > 0
            )
        )
        return {item_id: TrackCheckOut.model_validate(check) for item_id, check in rows}


async def errors_summary(
    sessions: async_sessionmaker[AsyncSession], tracks: int
) -> ErrorSummaryOut:
    """Summarise the cache against a library of `tracks` tracks."""
    failed = await failing(sessions)
    async with sessions() as session:
        checked, checked_at = (
            await session.execute(
                select(func.count(), func.max(TrackCheck.checked_at)).select_from(
                    TrackCheck
                )
            )
        ).one()
    rules: dict[str, int] = dict.fromkeys(RULES, 0)
    for check in failed.values():
        for rule in rules_of(check):
            rules[rule] += 1
    return ErrorSummaryOut(
        total=len(failed),
        rules=rules,
        checked=checked,
        stale=max(0, tracks - checked),
        checked_at=checked_at,
    )

"""Prune old history and empty orphaned trash: the only code that deletes backups."""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Final

from rn_forge.commons import AppLogger
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.media.trash import TrashFile, delete_trashed, list_trash, reference_keys
from apollo_api.platform.errors import WriteFailedError
from apollo_api.platform.models import AuditEntry, AuditOp, AuditState
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.plans import RefusalOut

_LOG = AppLogger.get_logger("apollo.cleanup")

#: How long history is kept by default (ADR-0009).
TTL_DAYS: Final = 90

_UNFINISHED: Final = frozenset({AuditState.PENDING, AuditState.FAILED})
_CHUNK: Final = 500


@dataclass(frozen=True, slots=True)
class PrunedBatch:
    """One batch to forget, and the backups only it needs."""

    batch_id: str
    created_at: datetime  # its newest entry
    entries: int
    files: list[TrashFile]


@dataclass(frozen=True, slots=True)
class PrunePlan:
    """The batches to prune, and the old ones that are kept."""

    batches: list[PrunedBatch]
    refusals: list[RefusalOut]


@dataclass(frozen=True, slots=True)
class Removed:
    """What a cleanup deleted, and how many files it could not."""

    files: int
    bytes: int
    failed: int


@dataclass(frozen=True, slots=True)
class _Entry:
    batch_id: str
    created_at: datetime
    state: AuditState
    backup_path: str | None


async def _scan(
    sessions: async_sessionmaker[AsyncSession], trash: Path
) -> tuple[list[TrashFile], dict[str, list[_Entry]]]:
    """Return the trash files and every entry by batch."""
    # Listed before the entries are read, so that a file moved into the trash
    # meanwhile is not taken for an orphan.
    files = await asyncio.to_thread(list_trash, trash)
    query = select(
        AuditEntry.batch_id,
        AuditEntry.created_at,
        AuditEntry.state,
        AuditEntry.backup_path,
    )
    batches: dict[str, list[_Entry]] = {}
    async with sessions() as session:
        for row in await session.execute(query):
            batches.setdefault(row.batch_id, []).append(_Entry(*row))
    return files, batches


def _references(entries: Sequence[_Entry], trash: Path) -> set[str]:
    return {
        key
        for entry in entries
        if entry.backup_path is not None
        for key in reference_keys(entry.backup_path, trash)
    }


async def plan_prune(
    sessions: async_sessionmaker[AsyncSession],
    *,
    trash: Path,
    older_than_days: int,
    now: datetime,
) -> PrunePlan:
    """Plan the removal of the batches whose newest entry is past the cut-off."""
    files, batches = await _scan(sessions, trash)
    cutoff = now - timedelta(days=older_than_days)
    pruned: list[tuple[datetime, str]] = []
    refusals: list[RefusalOut] = []
    for batch_id, entries in batches.items():
        newest = max(entry.created_at for entry in entries)
        if newest >= cutoff:
            continue
        if any(entry.state in _UNFINISHED for entry in entries):
            message = f"batch {batch_id[:8]} did not finish cleanly; it is kept"
            refusals.append(RefusalOut(id=0, code="unfinished", message=message))
            continue
        pruned.append((newest, batch_id))
    pruned.sort()
    going = {batch_id for _, batch_id in pruned}
    kept: set[str] = set()
    for batch_id, entries in batches.items():
        if batch_id not in going:
            kept |= _references(entries, trash)
    plan: list[PrunedBatch] = []
    for newest, batch_id in pruned:
        entries = batches[batch_id]
        wanted = _references(entries, trash) - kept
        own = [file for file in files if file.key in wanted]
        kept |= wanted  # a file two pruned batches share is listed once
        plan.append(PrunedBatch(batch_id, newest, len(entries), own))
    return PrunePlan(plan, refusals)


async def plan_empty(
    sessions: async_sessionmaker[AsyncSession], *, trash: Path
) -> list[TrashFile]:
    """List the files no entry refers to, outside the folders of unfinished batches."""
    files, batches = await _scan(sessions, trash)
    referenced: set[str] = set()
    unfinished: set[str] = set()
    for batch_id, entries in batches.items():
        referenced |= _references(entries, trash)
        if any(entry.state in _UNFINISHED for entry in entries):
            unfinished.add(batch_id.casefold())
    return [
        file
        for file in files
        if file.key not in referenced and file.key.split("/", 1)[0] not in unfinished
    ]


async def _delete(files: Sequence[TrashFile], trash: Path) -> Removed:
    removed = size = failed = 0
    for file in files:
        try:
            await asyncio.to_thread(delete_trashed, file, trash=trash)
        except OSError, ValueError:
            _LOG.warning(
                "trash file not removed | path={}", str(file.path), exc_info=True
            )
            failed += 1
        else:
            removed += 1
            size += file.bytes
    return Removed(removed, size, failed)


async def apply_prune(
    batch: AuditBatch,
    plan: PrunePlan,
    *,
    sessions: async_sessionmaker[AsyncSession],
    trash: Path,
    older_than_days: int,
) -> Removed:
    """Delete the planned entries, then their backups, as one audited act."""
    files = [file for pruned in plan.batches for file in pruned.files]
    ids = [pruned.batch_id for pruned in plan.batches]
    summary: dict[str, Any] = {
        "olderThanDays": older_than_days,
        "batches": len(ids),
        "entries": sum(pruned.entries for pruned in plan.batches),
        "files": len(files),
        "bytes": sum(file.bytes for file in files),
    }
    removed = Removed(0, 0, 0)
    async with batch.step(
        AuditOp.PRUNE, path_before=str(trash), tags_after=summary
    ) as step:
        # Committed before any file goes, so no entry can name a missing backup.
        async with sessions() as session:
            for start in range(0, len(ids), _CHUNK):
                chunk = ids[start : start + _CHUNK]
                await session.execute(
                    delete(AuditEntry).where(AuditEntry.batch_id.in_(chunk))
                )
            await session.commit()
        removed = await _delete(files, trash)
    if step.error is not None:
        raise WriteFailedError("the cleanup could not be completed")
    return removed


async def apply_empty(
    batch: AuditBatch, files: Sequence[TrashFile], *, trash: Path
) -> Removed:
    """Delete the unreferenced files as one audited act."""
    summary: dict[str, Any] = {
        "files": len(files),
        "bytes": sum(file.bytes for file in files),
    }
    removed = Removed(0, 0, 0)
    async with batch.step(
        AuditOp.EMPTY_TRASH, path_before=str(trash), tags_after=summary
    ) as step:
        removed = await _delete(files, trash)
    if step.error is not None:
        raise WriteFailedError("the cleanup could not be completed")
    return removed

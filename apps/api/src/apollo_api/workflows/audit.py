"""ADR-0009's "audit before acting": each entry is committed before its act."""

from __future__ import annotations

from collections.abc import AsyncGenerator, Awaitable, Callable, Collection
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path
from typing import Any, Final, Self

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.index.actor import LibraryActor
from apollo_api.index.mutations import move_item, write_tags
from apollo_api.platform.models import (
    AuditEntry,
    AuditOp,
    AuditState,
    new_id,
    utcnow,
)
from apollo_api.platform.settings import Settings


@dataclass(slots=True)
class AuditStep:
    """One audited act: its entry id, and columns to set when it completes."""

    id: str
    updates: dict[str, Any] = field(default_factory=dict[str, Any])


class AuditBatch:
    """A group of audited acts that share one batch id."""

    def __init__(
        self,
        sessions: async_sessionmaker[AsyncSession],
        *,
        job_id: str | None = None,
    ) -> None:
        self._sessions = sessions
        self.id: str = new_id()
        self.job_id = job_id
        self.failed: list[str] = []

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *exc: object) -> None:
        async with self._sessions() as session:
            rows = (
                await session.execute(
                    select(AuditEntry).where(
                        AuditEntry.batch_id == self.id,
                        AuditEntry.state == AuditState.PENDING,
                    )
                )
            ).scalars()
            for row in rows:
                row.state = AuditState.FAILED
                row.error = "batch ended before the step completed"
                self.failed.append(row.id)
            await session.commit()

    async def _finish(
        self,
        entry_id: str,
        state: AuditState,
        error: str | None,
        updates: dict[str, Any],
    ) -> None:
        async with self._sessions() as session:
            row = await session.get(AuditEntry, entry_id)
            if row is None:  # pragma: no cover - the entry was committed above
                return
            row.state = state
            row.error = error
            for key, value in updates.items():
                setattr(row, key, value)
            await session.commit()

    @asynccontextmanager
    async def step(
        self,
        op: AuditOp,
        *,
        item_id: int | None = None,
        path_before: str | None = None,
        path_after: str | None = None,
        tags_before: dict[str, Any] | None = None,
        tags_after: dict[str, Any] | None = None,
        backup_path: str | None = None,
        reverts_id: str | None = None,
    ) -> AsyncGenerator[AuditStep]:
        """Commit a pending entry, run the act, then record its outcome."""
        entry_id = new_id()
        async with self._sessions() as session:
            session.add(
                AuditEntry(
                    id=entry_id,
                    batch_id=self.id,
                    job_id=self.job_id,
                    op=op,
                    state=AuditState.PENDING,
                    item_id=item_id,
                    path_before=path_before,
                    path_after=path_after,
                    tags_before=tags_before,
                    tags_after=tags_after,
                    backup_path=backup_path,
                    reverts_id=reverts_id,
                )
            )
            await session.commit()
        step = AuditStep(id=entry_id)
        try:
            yield step
        except Exception as exc:  # noqa: BLE001 - a failed act is recorded, not raised
            self.failed.append(entry_id)
            await self._finish(entry_id, AuditState.FAILED, str(exc), {})
        else:
            await self._finish(entry_id, AuditState.DONE, None, step.updates)


@dataclass(frozen=True, slots=True)
class UndoContext:
    """What an inverse needs: the databases, the library and the undo batch."""

    sessions: async_sessionmaker[AsyncSession]
    library: LibraryActor
    settings: Settings
    batch: AuditBatch


type Inverse = Callable[[AuditEntry, UndoContext, AuditStep], Awaitable[None]]


async def _undo_tag_write(entry: AuditEntry, ctx: UndoContext, step: AuditStep) -> None:
    assert entry.item_id is not None
    await ctx.library.run(
        partial(write_tags, item_id=entry.item_id, changes=entry.tags_before or {})
    )


async def _undo_file_move(entry: AuditEntry, ctx: UndoContext, step: AuditStep) -> None:
    assert entry.item_id is not None
    assert entry.path_before is not None
    await ctx.library.run(
        partial(
            move_item,
            item_id=entry.item_id,
            destination=Path(entry.path_before),
            root=ctx.settings.library_root,
        )
    )


#: Each operation's reversal. S1.8.3 registers the rest.
INVERSES: Final[dict[AuditOp, Inverse]] = {
    AuditOp.TAG_WRITE: _undo_tag_write,
    AuditOp.FILE_MOVE: _undo_file_move,
}


@dataclass(frozen=True, slots=True)
class UndoResult:
    """What one undo did, by the original entries' ids, newest first."""

    batch_id: str  # the undo batch
    reverts_batch_id: str  # the batch that was undone
    undone: list[str]
    failed: list[str]
    skipped: list[str]


async def _mark(
    sessions: async_sessionmaker[AsyncSession], entry_id: str, **values: Any
) -> None:
    async with sessions() as session:
        row = await session.get(AuditEntry, entry_id)
        if row is None:  # pragma: no cover - loaded just before
            return
        for key, value in values.items():
            setattr(row, key, value)
        await session.commit()


async def undo(
    batch_id: str,
    *,
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    settings: Settings,
    skip: Collection[str] = (),
    job_id: str | None = None,
) -> UndoResult:
    """Replay a batch's completed entries newest first, auditing each reversal."""
    async with sessions() as session:
        entries = list(
            (
                await session.execute(
                    select(AuditEntry)
                    .where(
                        AuditEntry.batch_id == batch_id,
                        AuditEntry.state == AuditState.DONE,
                        AuditEntry.undone_at.is_(None),
                    )
                    .order_by(AuditEntry.created_at.desc())
                )
            ).scalars()
        )
    undone: list[str] = []
    failed: list[str] = []
    skipped: list[str] = []
    async with AuditBatch(sessions, job_id=job_id) as batch:
        ctx = UndoContext(sessions, library, settings, batch)
        for entry in entries:
            if entry.id in skip:
                await _mark(sessions, entry.id, undo_error="skipped")
                skipped.append(entry.id)
                continue
            inverse = INVERSES.get(entry.op)
            if inverse is None:
                await _mark(sessions, entry.id, undo_error=f"no inverse for {entry.op}")
                failed.append(entry.id)
                continue
            async with batch.step(
                entry.op,
                item_id=entry.item_id,
                path_before=entry.path_after,
                path_after=entry.path_before,
                tags_before=entry.tags_after,
                tags_after=entry.tags_before,
                reverts_id=entry.id,
            ) as step:
                await inverse(entry, ctx, step)
            if step.id in batch.failed:
                error = (await _fetch(sessions, step.id)).error
                await _mark(sessions, entry.id, undo_error=error)
                failed.append(entry.id)
            else:
                await _mark(sessions, entry.id, undone_at=utcnow())
                undone.append(entry.id)
    return UndoResult(batch.id, batch_id, undone, failed, skipped)


async def _fetch(
    sessions: async_sessionmaker[AsyncSession], entry_id: str
) -> AuditEntry:
    async with sessions() as session:
        return (
            await session.execute(select(AuditEntry).where(AuditEntry.id == entry_id))
        ).scalar_one()

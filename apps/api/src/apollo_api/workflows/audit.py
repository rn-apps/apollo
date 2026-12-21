"""ADR-0009's "audit before acting": each entry is committed before its act."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import Any, Self

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.platform.models import AuditEntry, AuditOp, AuditState, new_id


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

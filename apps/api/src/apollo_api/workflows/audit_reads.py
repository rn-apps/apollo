"""The audit trail as the History page lists it: entries and batches, newest first."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final

from rn_forge.sqlalchemy.jobs import Job
from rn_forge.sqlalchemy.pagination import keyset, next_page_token
from rn_forge.web import Cursor, OrderField
from sqlalchemy import ColumnElement, and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from apollo_api.platform.models import AuditEntry, AuditOp, AuditState

#: Operations no entry of which can be undone.
NOT_UNDOABLE_OPS: Final = frozenset({AuditOp.PRUNE, AuditOp.EMPTY_TRASH})

_NEWEST_FIRST: Final = (OrderField("createdAt", descending=True),)


@dataclass(frozen=True, slots=True)
class BatchRow:
    """One batch with its counts, and the job that made it if that job is still kept."""

    batch_id: str
    created_at: datetime
    entry_count: int
    undone_count: int
    failed_count: int
    undoable_count: int
    ops: dict[str, int]
    job: Job | None


def _token(created_at: Sequence[datetime], ids: Sequence[str], size: int) -> str | None:
    """Return the next page's token, given up to `size + 1` rows' sort values and ids."""
    if len(ids) <= size:
        return None
    return next_page_token([created_at[size - 1]], ids[size - 1], _NEWEST_FIRST)


async def page_entries(
    session: AsyncSession,
    *,
    batch_id: str | None,
    item_id: int | None,
    size: int,
    cursor: Cursor | None,
) -> tuple[list[AuditEntry], str | None, int]:
    """Return one page of entries, the next page's token and the filtered count."""
    filters: list[ColumnElement[bool]] = []
    if batch_id is not None:
        filters.append(AuditEntry.batch_id == batch_id)
    if item_id is not None:
        filters.append(AuditEntry.item_id == item_id)
    total = await session.scalar(
        select(func.count()).select_from(AuditEntry).where(*filters)
    )
    stmt = keyset(
        select(AuditEntry).where(*filters),
        columns={"createdAt": AuditEntry.created_at.expression},
        terms=_NEWEST_FIRST,
        cursor=cursor,
        id_column=AuditEntry.id.expression,
    ).limit(size + 1)
    rows = list((await session.execute(stmt)).scalars())
    token = _token([r.created_at for r in rows], [r.id for r in rows], size)
    return rows[:size], token, total or 0


def _count_if(condition: ColumnElement[bool]) -> ColumnElement[int]:
    return func.sum(case((condition, 1), else_=0))


async def page_batches(
    session: AsyncSession,
    *,
    job_id: str | None,
    size: int,
    cursor: Cursor | None,
) -> tuple[list[BatchRow], str | None, int]:
    """Return one page of batches, the next page's token and the filtered count."""
    undoable = and_(
        AuditEntry.state == AuditState.DONE,
        AuditEntry.undone_at.is_(None),
        AuditEntry.op.not_in(NOT_UNDOABLE_OPS),
        # A push to Music.app records no format.
        or_(
            AuditEntry.op != AuditOp.EXPORT,
            AuditEntry.tags_after["format"].as_string() == "m3u8",
        ),
    )
    grouped = select(
        AuditEntry.batch_id,
        func.min(AuditEntry.created_at).label("created_at"),
        func.count().label("entry_count"),
        _count_if(AuditEntry.undone_at.is_not(None)).label("undone_count"),
        _count_if(AuditEntry.state == AuditState.FAILED).label("failed_count"),
        _count_if(undoable).label("undoable_count"),
        func.max(AuditEntry.job_id).label("job_id"),
    ).group_by(AuditEntry.batch_id)
    if job_id is not None:
        grouped = grouped.where(AuditEntry.job_id == job_id)
    sub = grouped.subquery()
    total = await session.scalar(select(func.count()).select_from(sub))
    stmt = keyset(
        select(sub),
        columns={"createdAt": sub.c.created_at},
        terms=_NEWEST_FIRST,
        cursor=cursor,
        id_column=sub.c.batch_id,
    ).limit(size + 1)
    rows = (await session.execute(stmt)).all()
    token = _token([r.created_at for r in rows], [r.batch_id for r in rows], size)
    kept = rows[:size]
    ops: dict[str, dict[str, int]] = {r.batch_id: {} for r in kept}
    per_op = await session.execute(
        select(AuditEntry.batch_id, AuditEntry.op, func.count())
        .where(AuditEntry.batch_id.in_(ops))
        .group_by(AuditEntry.batch_id, AuditEntry.op)
    )
    for batch_id, op, count in per_op:
        ops[batch_id][op.value] = count
    job_ids: list[Any] = [r.job_id for r in kept if r.job_id is not None]
    found = await session.scalars(select(Job).where(Job.id.in_(job_ids)))
    jobs = {job.id: job for job in found}
    batches = [
        BatchRow(
            batch_id=r.batch_id,
            created_at=r.created_at,
            entry_count=r.entry_count,
            undone_count=r.undone_count,
            failed_count=r.failed_count,
            undoable_count=r.undoable_count,
            ops=ops[r.batch_id],
            job=jobs.get(r.job_id),
        )
        for r in kept
    ]
    return batches, token, total or 0

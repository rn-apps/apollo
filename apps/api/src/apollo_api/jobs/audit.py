"""Audit job handlers: the `undo` job reverses one audit batch."""

from __future__ import annotations

from collections.abc import Collection
from typing import Any, cast

from rn_forge.sqlalchemy.jobs import JobContext
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.apple.music import MusicApp
from apollo_api.index.actor import LibraryActor
from apollo_api.jobs.check import recheck_after
from apollo_api.platform.models import AuditEntry
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.audit import undo


async def _reasons(
    sessions: async_sessionmaker[AsyncSession], ids: Collection[str]
) -> dict[str, str | None]:
    """Map each failed entry id to its recorded undo error."""
    if not ids:
        return {}
    async with sessions() as session:
        rows = await session.execute(
            select(AuditEntry.id, AuditEntry.undo_error).where(AuditEntry.id.in_(ids))
        )
        return {row[0]: row[1] for row in rows}


async def undo_job(ctx: JobContext) -> dict[str, Any]:
    """Undo the payload's batch, skipping the entries its preview refused."""
    sessions = cast(async_sessionmaker[AsyncSession], ctx.resources["sessions"])
    library = cast(LibraryActor, ctx.resources["library"])
    result = await undo(
        ctx.payload["batchId"],
        sessions=sessions,
        library=library,
        settings=get_settings(),
        skip=ctx.payload.get("skip", []),
        job_id=ctx.job_id,
        music=cast(MusicApp, ctx.resources["music"]),
    )
    async with sessions() as session:
        touched = await session.scalars(
            select(AuditEntry.item_id).where(
                AuditEntry.batch_id == result.batch_id,
                AuditEntry.item_id.is_not(None),
            )
        )
        ids = [item_id for item_id in touched if item_id is not None]
    await recheck_after(ctx, ids)
    reasons = await _reasons(sessions, result.failed)
    return {
        "batchId": result.batch_id,
        "undone": result.undone,
        "failed": [{"id": i, "reason": reasons.get(i)} for i in result.failed],
    }

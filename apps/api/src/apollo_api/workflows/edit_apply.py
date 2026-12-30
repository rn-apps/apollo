"""Applying one plan item: write its tags, then move its file (ADR-0014)."""

from __future__ import annotations

from functools import partial
from pathlib import Path

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.index.actor import LibraryActor
from apollo_api.index.mutations import move_item, write_tags
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import Settings
from apollo_api.workflows.audit import AuditBatch, undo
from apollo_api.workflows.plans import PlanItemOut


async def apply_item(
    batch: AuditBatch,
    item: PlanItemOut,
    *,
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    settings: Settings,
) -> str | None:
    """Write one plan item's tags, then move its file; return why it failed, or None."""
    async with batch.step(
        AuditOp.TAG_WRITE,
        item_id=item.id,
        path_before=item.path,
        path_after=item.path,
        tags_before=item.before,
        tags_after=item.after,
    ) as written:
        await library.run(partial(write_tags, item_id=item.id, changes=item.after))
    relocation = item.relocation
    if written.error is not None or relocation is None:
        return written.error
    async with batch.step(
        AuditOp.FILE_MOVE,
        item_id=item.id,
        path_before=relocation.source,
        path_after=relocation.destination,
    ) as moved:
        await library.run(
            partial(
                move_item,
                item_id=item.id,
                destination=Path(relocation.destination),
                root=settings.library_root,
            )
        )
    if moved.error is not None:
        # ADR-0014: the tag write and the move succeed or fail together.
        await undo(
            batch.id,
            sessions=sessions,
            library=library,
            settings=settings,
            only=[written.id],
            job_id=batch.job_id,
        )
    return moved.error

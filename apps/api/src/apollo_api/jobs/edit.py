"""Edit job handlers: `bulk_edit` applies one previewed edit, `relocate` moves files."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, cast

from beets.library import Library
from pydantic import TypeAdapter
from rn_forge.sqlalchemy.jobs import JobContext
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.apple.music import MusicApp
from apollo_api.index.actor import LibraryActor
from apollo_api.jobs.check import recheck_after
from apollo_api.jobs.notes import progress_note
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.annotations import follow_renames
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.bulk_edit import (
    BulkPlan,
    Operation,
    plan_bulk_edit,
    plan_item_changes,
)
from apollo_api.workflows.edit_apply import apply_item
from apollo_api.workflows.plans import PlanItemOut, TagValue
from apollo_api.workflows.relocate import apply_move, plan_relocation
from apollo_api.workflows.scope import items_by_id

_OPERATIONS: TypeAdapter[list[Operation]] = TypeAdapter(list[Operation])


def _planner(payload: dict[str, Any]) -> Callable[[Library], BulkPlan]:
    """Return the planning call for the payload, to run on the actor."""
    if "changes" in payload:
        changes: dict[str, dict[str, TagValue]] = payload["changes"]
        return lambda lib: plan_item_changes(
            (item, changes[str(item.id)])
            for item in items_by_id(lib, map(int, changes))
        )
    ids: list[int] = payload["ids"]
    operations = _OPERATIONS.validate_python(payload["operations"])
    return lambda lib: plan_bulk_edit(lib, items_by_id(lib, ids), operations)


async def bulk_edit(ctx: JobContext) -> dict[str, Any]:
    """Apply the payload's operations or per-track changes, as one audit batch."""
    sessions = cast(async_sessionmaker[AsyncSession], ctx.resources["sessions"])
    library = cast(LibraryActor, ctx.resources["library"])
    plan = await library.run(_planner(ctx.payload))
    failed: list[dict[str, Any]] = [
        {"id": r.id, "reason": r.message} for r in plan.refusals
    ]
    total = len(plan.items)
    applied: list[PlanItemOut] = []
    try:
        async with AuditBatch(sessions, job_id=ctx.job_id) as batch:
            for done, item in enumerate(plan.items, start=1):
                await ctx.checkpoint()
                error = await apply_item(
                    batch,
                    item,
                    sessions=sessions,
                    library=library,
                    settings=get_settings(),
                )
                if error is None:
                    applied.append(item)
                else:
                    failed.append({"id": item.id, "reason": error})
                await ctx.progress(done, total, progress_note(done, total))
            await follow_renames(
                batch,
                applied,
                sessions=sessions,
                library=library,
                settings=get_settings(),
            )
    finally:
        await recheck_after(ctx, [item.id for item in plan.items])
    return {"batchId": batch.id, "changed": len(applied), "failed": failed}


async def relocate(ctx: JobContext) -> dict[str, Any]:
    """Move the payload's `ids` where their tags put them, as one audit batch."""
    sessions = cast(async_sessionmaker[AsyncSession], ctx.resources["sessions"])
    library = cast(LibraryActor, ctx.resources["library"])
    music = cast(MusicApp, ctx.resources["music"])
    settings = get_settings()
    root = settings.library_root.expanduser().resolve()
    ids: list[int] = ctx.payload["ids"]
    plan = await library.run(
        lambda lib: plan_relocation(lib, items_by_id(lib, ids), root)
    )
    failed: list[dict[str, Any]] = [
        {"id": r.id, "reason": r.message} for r in plan.refusals
    ]
    total = len(plan.items)
    moved: list[PlanItemOut] = []
    outcomes: list[bool | None] = []
    try:
        async with AuditBatch(sessions, job_id=ctx.job_id) as batch:
            for done, item in enumerate(plan.items, start=1):
                await ctx.checkpoint()
                error, updated = await apply_move(
                    batch,
                    item,
                    sessions=sessions,
                    library=library,
                    settings=settings,
                    music=music,
                )
                if error is None:
                    moved.append(item)
                else:
                    failed.append({"id": item.id, "reason": error})
                outcomes.append(updated)
                await ctx.progress(done, total, progress_note(done, total))
            await follow_renames(
                batch,
                moved,
                sessions=sessions,
                library=library,
                settings=settings,
            )
    finally:
        await recheck_after(ctx, [item.id for item in plan.items])
    return {
        "batchId": batch.id,
        "changed": len(moved),
        "failed": failed,
        "musicUpdated": outcomes.count(True),
        "musicFailed": outcomes.count(False),
    }

"""Edit job handlers: the `bulk_edit` job applies one previewed bulk edit."""

from __future__ import annotations

from typing import Any, cast

from pydantic import TypeAdapter
from rn_forge.sqlalchemy.jobs import JobContext
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.index.actor import LibraryActor
from apollo_api.jobs.notes import progress_note
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.annotations import follow_renames
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.bulk_edit import Operation, plan_bulk_edit
from apollo_api.workflows.edit_apply import apply_item
from apollo_api.workflows.plans import PlanItemOut
from apollo_api.workflows.scope import items_by_id

_OPERATIONS: TypeAdapter[list[Operation]] = TypeAdapter(list[Operation])


async def bulk_edit(ctx: JobContext) -> dict[str, Any]:
    """Apply the payload's operations to its tracks, as one audit batch."""
    sessions = cast(async_sessionmaker[AsyncSession], ctx.resources["sessions"])
    library = cast(LibraryActor, ctx.resources["library"])
    ids: list[int] = ctx.payload["ids"]
    operations = _OPERATIONS.validate_python(ctx.payload["operations"])
    plan = await library.run(
        lambda lib: plan_bulk_edit(lib, items_by_id(lib, ids), operations)
    )
    failed: list[dict[str, Any]] = [
        {"id": r.id, "reason": r.message} for r in plan.refusals
    ]
    total = len(plan.items)
    applied: list[PlanItemOut] = []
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
    return {"batchId": batch.id, "changed": len(applied), "failed": failed}

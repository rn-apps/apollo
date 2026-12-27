"""The audit API: preview and queue the undo of one batch (ADR-0009)."""

from __future__ import annotations

from fastapi import APIRouter, Request, Response
from rn_forge.sqlalchemy.jobs import JobWorker
from rn_forge.web import NotFound, WireModel

from apollo_api.jobs.worker import JobType
from apollo_api.routes.jobs import JobSubmitted
from apollo_api.routes.status import require_capability
from apollo_api.workflows.plans import PlanOut, plan_token, require_plan_token
from apollo_api.workflows.undo_plan import plan_undo

router = APIRouter(prefix="/v1/audit", tags=["audit"])


class UndoIn(WireModel):
    """An undo of one batch; a dry run unless `dry_run` is false."""

    dry_run: bool = True
    plan_token: str | None = None


@router.post(
    "/batches/{batch_id}/undo",
    operation_id="undoCreate",
    responses={202: {"model": JobSubmitted, "description": "The undo job is queued."}},
)
async def undo_batch(
    request: Request, response: Response, batch_id: str, body: UndoIn
) -> PlanOut | JobSubmitted:
    """Preview a batch's undo as a plan, or queue it as an `undo` job against the plan's token."""
    try:
        plan = await plan_undo(
            batch_id,
            sessions=request.app.state.sessions,
            library=request.app.state.library,
        )
    except LookupError as exc:
        raise NotFound("audit batch {} not found", batch_id) from exc
    # A staged file is outside the library, so its undo needs no capability.
    if plan.touches_library:
        require_capability("library_mutation")(request)
    token = plan_token("audit.undo", {"batchId": batch_id}, plan.states)
    if body.dry_run:
        return PlanOut(
            items=plan.items,
            refusals=plan.refusals,
            affected=len(plan.items),
            truncated=False,
            plan_token=token,
        )
    require_plan_token(token, body.plan_token)
    worker: JobWorker = request.app.state.jobs
    job_id = await worker.enqueue(
        JobType.UNDO, {"batchId": batch_id, "skip": plan.refused}
    )
    response.status_code = 202
    return JobSubmitted(job_id=job_id)

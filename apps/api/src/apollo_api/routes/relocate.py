"""The relocation API: preview, then queue, moving files to where tags put them."""

from __future__ import annotations

from typing import Final

from fastapi import APIRouter, Depends, Request
from rn_forge.sqlalchemy.jobs import JobWorker

from apollo_api.index.actor import LibraryActor
from apollo_api.jobs.worker import JobType
from apollo_api.platform.settings import get_settings
from apollo_api.routes.jobs import JobSubmitted
from apollo_api.routes.status import require_capability
from apollo_api.workflows.plans import PlanOut, plan_token, require_plan_token
from apollo_api.workflows.relocate import RelocationPlan, plan_relocation
from apollo_api.workflows.scope import TrackScope, scope_items

router = APIRouter(prefix="/v1/relocate", tags=["relocate"])

PREVIEW_LIMIT: Final = 200


class RelocateApplyIn(TrackScope):
    """The previewed scope and the token its plan returned."""

    plan_token: str


async def _plan(request: Request, scope: TrackScope) -> tuple[RelocationPlan, str]:
    """Plan the scope's moves on the actor, with the token that covers them."""
    library: LibraryActor = request.app.state.library
    root = get_settings().library_root.expanduser().resolve()
    plan = await library.run(
        lambda lib: plan_relocation(lib, scope_items(lib, scope), root)
    )
    body = scope.model_dump(by_alias=True)
    return plan, plan_token("relocate", body, plan.states)


@router.post(
    "/plan",
    operation_id="relocatePlan",
    dependencies=[Depends(require_capability("library_mutation"))],
)
async def create_relocate_plan(request: Request, body: TrackScope) -> PlanOut:
    """Preview where each selected file would move, and why some cannot."""
    plan, token = await _plan(request, body)
    return PlanOut(
        items=plan.items[:PREVIEW_LIMIT],
        refusals=plan.refusals,
        affected=len(plan.items),
        truncated=len(plan.items) > PREVIEW_LIMIT,
        plan_token=token,
    )


@router.post(
    "/apply",
    operation_id="relocateApply",
    status_code=202,
    dependencies=[Depends(require_capability("library_mutation"))],
)
async def apply_relocate_plan(request: Request, body: RelocateApplyIn) -> JobSubmitted:
    """Queue the previewed moves as a `relocate` job."""
    plan, token = await _plan(request, body)
    require_plan_token(token, body.plan_token)
    worker: JobWorker = request.app.state.jobs
    job_id = await worker.enqueue(
        JobType.RELOCATE, {"ids": [item.id for item in plan.items]}
    )
    return JobSubmitted(job_id=job_id)

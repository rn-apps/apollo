"""The relocation API: a dry run of moving files to where their tags put them."""

from __future__ import annotations

from typing import Final

from fastapi import APIRouter, Depends, Request

from apollo_api.index.actor import LibraryActor
from apollo_api.platform.settings import get_settings
from apollo_api.routes.status import require_capability
from apollo_api.workflows.plans import PlanOut, plan_token
from apollo_api.workflows.relocate import plan_relocation
from apollo_api.workflows.scope import TrackScope, scope_items

router = APIRouter(prefix="/v1/relocate", tags=["relocate"])

PREVIEW_LIMIT: Final = 200


@router.post(
    "/plan",
    operation_id="relocatePlan",
    dependencies=[Depends(require_capability("library_mutation"))],
)
async def create_relocate_plan(request: Request, body: TrackScope) -> PlanOut:
    """Preview where each selected file would move, and why some cannot."""
    library: LibraryActor = request.app.state.library
    root = get_settings().library_root.expanduser().resolve()
    plan = await library.run(
        lambda lib: plan_relocation(lib, scope_items(lib, body), root)
    )
    return PlanOut(
        items=plan.items[:PREVIEW_LIMIT],
        refusals=plan.refusals,
        affected=len(plan.items),
        truncated=len(plan.items) > PREVIEW_LIMIT,
        plan_token=plan_token("relocate", body.model_dump(by_alias=True), plan.states),
    )

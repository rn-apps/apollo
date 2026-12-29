"""The proposals API: tags suggested for staged files and tracks, and accepted."""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from typing import Final

from beets.library import Item, Library
from fastapi import APIRouter, Request, Response
from rn_forge.sqlalchemy.jobs import JobWorker
from rn_forge.web import DomainConflict, NotFound

from apollo_api.index.actor import LibraryActor
from apollo_api.jobs.worker import JobType
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import get_settings
from apollo_api.routes.jobs import JobSubmitted
from apollo_api.routes.status import require_capability
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.bulk_edit import BulkPlan, plan_item_changes
from apollo_api.workflows.inbox import InboxFiles
from apollo_api.workflows.inbox_edit import (
    InboxBulkApplyOut,
    InboxBulkPlan,
    InboxFailureOut,
    InboxPlanOut,
    InboxRefusalOut,
    apply_change,
    plan_inbox_edit,
)
from apollo_api.workflows.plans import (
    PlanOut,
    RefusalOut,
    TagValue,
    plan_token,
    require_plan_token,
)
from apollo_api.workflows.proposals import (
    AcceptIn,
    ProposalsIn,
    ProposalsOut,
    propose,
    split_accept,
)

router = APIRouter(prefix="/v1/proposals", tags=["proposals"])

PREVIEW_LIMIT: Final = 200


@router.post("", operation_id="proposalsCreate")
async def create_proposals(request: Request, body: ProposalsIn) -> ProposalsOut:
    """Propose tags from filename, `.info.json` and path; nothing is written."""
    return await propose(
        body,
        inbox=request.app.state.inbox,
        library=request.app.state.library,
        settings=get_settings(),
    )


def _plan_staged(
    inbox: InboxFiles, targets: Sequence[tuple[str, dict[str, TagValue]]]
) -> InboxBulkPlan:
    """Plan each staged file's own changes, refusing the missing and unreadable."""
    plan = InboxBulkPlan([], [])
    for target, changes in targets:
        path = target.removeprefix("inbox:")
        try:
            change = plan_inbox_edit(inbox, path, changes)
        except NotFound:
            code, message = "missing", f"inbox file {path} not found"
        except DomainConflict:
            code, message = "unreadable", f"inbox file {path} cannot be read"
        else:
            if change.item is not None:
                plan.changes.append(change)
            continue
        plan.refusals.append(InboxRefusalOut(target=target, code=code, message=message))
    return plan


def _plan_tracks(
    lib: Library, targets: Sequence[tuple[str, dict[str, TagValue]]]
) -> BulkPlan:
    """Plan each track's own changes on the actor, refusing unknown ids."""
    found: list[tuple[Item, dict[str, TagValue]]] = []
    missing: list[RefusalOut] = []
    for target, changes in targets:
        item_id = int(target.removeprefix("track:"))
        item = lib.get_item(item_id)
        if item is None:
            message = f"track {item_id} not found"
            missing.append(RefusalOut(id=item_id, code="missing", message=message))
        else:
            found.append((item, changes))
    plan = plan_item_changes(found)
    plan.refusals[:0] = missing
    return plan


async def _accept_staged(
    request: Request,
    body: AcceptIn,
    targets: Sequence[tuple[str, dict[str, TagValue]]],
) -> InboxPlanOut | InboxBulkApplyOut:
    """Dry-run the staged files' changes into a plan, or write them at once."""
    plan = await asyncio.to_thread(_plan_staged, request.app.state.inbox, targets)
    token = plan_token(
        "proposals.accept",
        body.model_dump(by_alias=True),
        [change.state for change in plan.changes],
    )
    if body.dry_run:
        items = [change.item for change in plan.changes if change.item]
        return InboxPlanOut(
            items=items[:PREVIEW_LIMIT],
            refusals=plan.refusals,
            affected=len(items),
            truncated=len(items) > PREVIEW_LIMIT,
            plan_token=token,
        )
    require_plan_token(token, body.plan_token)
    failed = [
        InboxFailureOut(path=r.target.removeprefix("inbox:"), reason=r.message)
        for r in plan.refusals
    ]
    changed = 0
    async with AuditBatch(request.app.state.sessions) as batch:
        for change in plan.changes:
            error = await apply_change(
                batch, AuditOp.TAG_WRITE, change, settings=get_settings()
            )
            if error is None:
                changed += 1
            else:
                assert change.item is not None
                failed.append(InboxFailureOut(path=change.item.path, reason=error))
    return InboxBulkApplyOut(batch_id=batch.id, changed=changed, failed=failed)


async def _accept_tracks(
    request: Request,
    response: Response,
    body: AcceptIn,
    targets: Sequence[tuple[str, dict[str, TagValue]]],
) -> PlanOut | JobSubmitted:
    """Dry-run the tracks' changes into a plan, or queue them as a `bulk_edit` job."""
    require_capability("library_mutation")(request)
    library: LibraryActor = request.app.state.library
    plan = await library.run(lambda lib: _plan_tracks(lib, targets))
    token = plan_token("proposals.accept", body.model_dump(by_alias=True), plan.states)
    if body.dry_run:
        return PlanOut(
            items=plan.items[:PREVIEW_LIMIT],
            refusals=plan.refusals,
            affected=len(plan.items),
            truncated=len(plan.items) > PREVIEW_LIMIT,
            plan_token=token,
        )
    require_plan_token(token, body.plan_token)
    worker: JobWorker = request.app.state.jobs
    job_id = await worker.enqueue(
        JobType.BULK_EDIT,
        {"changes": {str(item.id): item.after for item in plan.items}},
    )
    response.status_code = 202
    return JobSubmitted(job_id=job_id)


@router.post(
    "/accept",
    operation_id="proposalsAccept",
    responses={
        202: {"model": JobSubmitted, "description": "The bulk edit job is queued."}
    },
)
async def accept_proposals(
    request: Request, response: Response, body: AcceptIn
) -> InboxPlanOut | InboxBulkApplyOut | PlanOut | JobSubmitted:
    """Preview per-target values, or write them: inbox files at once, tracks as a job."""
    kind, targets = split_accept(body)
    if kind == "inbox":
        return await _accept_staged(request, body, targets)
    return await _accept_tracks(request, response, body, targets)

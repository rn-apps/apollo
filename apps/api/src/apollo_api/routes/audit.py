"""The audit API: list entries and batches, and preview or queue a batch's undo (ADR-0009)."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request, Response
from rn_forge.fastapi import page_params
from rn_forge.sqlalchemy.jobs import JobState, JobWorker
from rn_forge.web import Cursor, NotFound, Page, WireModel

from apollo_api.jobs.worker import JobType
from apollo_api.platform.db import Session
from apollo_api.platform.models import AuditState
from apollo_api.routes.jobs import JobSubmitted
from apollo_api.routes.status import require_capability
from apollo_api.workflows.audit_reads import page_batches, page_entries
from apollo_api.workflows.plans import PlanOut, plan_token, require_plan_token
from apollo_api.workflows.undo_plan import plan_undo

router = APIRouter(prefix="/v1/audit", tags=["audit"])

PAGE = page_params(cap=500, default=100)


class AuditEntryOut(WireModel):
    """One audited act as the API shows it."""

    id: str
    batch_id: str
    job_id: str | None
    op: str
    state: AuditState
    item_id: int | None
    path_before: str | None
    path_after: str | None
    tags_before: dict[str, Any] | None
    tags_after: dict[str, Any] | None
    backup_path: str | None
    created_at: datetime
    undone_at: datetime | None
    undo_error: str | None
    error: str | None
    reverts_id: str | None


class AuditJobOut(WireModel):
    """The job that made a batch."""

    id: str
    type: str
    state: JobState
    progress_note: str | None


class AuditBatchOut(WireModel):
    """One batch with its counts."""

    batch_id: str
    created_at: datetime
    entry_count: int
    undone_count: int
    failed_count: int
    undoable_count: int
    ops: dict[str, int]
    job: AuditJobOut | None


@router.get("", operation_id="auditList")
async def list_entries(
    page: Annotated[tuple[int, Cursor | None], Depends(PAGE)],
    db: Session,
    batch_id: Annotated[str | None, Query(alias="batchId")] = None,
    item_id: Annotated[int | None, Query(alias="itemId")] = None,
) -> Page[AuditEntryOut]:
    """List audit entries, newest first."""
    size, cursor = page
    rows, token, total = await page_entries(
        db, batch_id=batch_id, item_id=item_id, size=size, cursor=cursor
    )
    return Page(
        items=[AuditEntryOut.model_validate(r, from_attributes=True) for r in rows],
        next_page_token=token,
        total_size=total,
    )


@router.get("/batches", operation_id="auditBatchesList")
async def list_batches(
    page: Annotated[tuple[int, Cursor | None], Depends(PAGE)],
    db: Session,
    job_id: Annotated[str | None, Query(alias="jobId")] = None,
) -> Page[AuditBatchOut]:
    """List audit batches, newest first."""
    size, cursor = page
    rows, token, total = await page_batches(db, job_id=job_id, size=size, cursor=cursor)
    return Page(
        items=[AuditBatchOut.model_validate(r, from_attributes=True) for r in rows],
        next_page_token=token,
        total_size=total,
    )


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

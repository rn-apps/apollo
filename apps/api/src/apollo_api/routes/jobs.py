"""The job API: submit, list, inspect and cancel jobs, and pause or resume the worker (ADR-0007)."""

from __future__ import annotations

import dataclasses
import hashlib
from datetime import datetime
from typing import Annotated, Any, Final, Literal, Self
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import Field
from rn_forge.fastapi import page_params
from rn_forge.sqlalchemy.jobs import Job, JobLog, JobState, JobWorker
from rn_forge.sqlalchemy.pagination import keyset
from rn_forge.web import (
    Cursor,
    DomainConflict,
    InvalidCursor,
    NotFound,
    OrderField,
    Page,
    ValidationFailed,
    WireModel,
    encode_cursor,
    field_error,
    format_order_by,
)
from sqlalchemy import select

from apollo_api.jobs.worker import JOB_SPECS, JobType
from apollo_api.platform.db import Session
from apollo_api.platform.errors import CapabilityUnavailableError
from apollo_api.workflows.job_search import job_filters

router = APIRouter(prefix="/v1/jobs", tags=["jobs"])

PAGE = page_params(cap=100, default=50)

#: Job types queued only through their own route, behind a plan token.
ROUTE_ONLY: Final = frozenset(
    {
        JobType.APPLE_SYNC,
        JobType.BULK_EDIT,
        JobType.INBOX_PROMOTE,
        JobType.INTAKE,
        JobType.RELOCATE,
        JobType.REPLACE,
        JobType.TRIM,
        JobType.UNDO,
    }
)


class JobSubmit(WireModel):
    """A request to run one job."""

    type: JobType
    payload: dict[str, Any] = Field(default_factory=dict)


class JobSubmitted(WireModel):
    """The id of a job accepted for running."""

    job_id: str


class JobOut(WireModel):
    """One job as the API shows it."""

    id: str
    type: str
    state: JobState
    progress: int
    progress_note: str | None
    error: str | None
    result: dict[str, Any] | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None

    @classmethod
    def from_job(cls, job: Job) -> Self:
        """Build the wire form of a job row."""
        return cls(
            id=job.id,
            type=job.type,
            state=job.state,
            progress=job.progress,
            progress_note=job.progress_note,
            error=job.error,
            result=job.result,
            created_at=job.created_at,
            started_at=job.started_at,
            finished_at=job.finished_at,
        )


class JobLogOut(WireModel):
    """One line of a job's log."""

    ts: datetime
    level: str
    message: str


class JobDetail(JobOut):
    """A job with its log, oldest line first."""

    log: list[JobLogOut]


class WorkerOut(WireModel):
    """The job worker's state and the number of jobs it holds."""

    state: Literal["held", "paused", "running"]
    held: int


def _worker(request: Request) -> JobWorker:
    """Return the job worker started with the application."""
    worker: JobWorker = request.app.state.jobs
    return worker


Worker = Annotated[JobWorker, Depends(_worker)]


def _worker_out(worker: JobWorker) -> WorkerOut:
    status = worker.status()
    return WorkerOut(state=status.state, held=status.held)


def _download_payload(request: Request, payload: dict[str, Any]) -> dict[str, Any]:
    """Refuse a download that cannot run; keep only its URL."""
    capability = request.app.state.tools.capabilities["download"]
    if not capability.available:
        raise CapabilityUnavailableError(
            "{} is unavailable: {}", "download", capability.reason
        )
    value = payload.get("url")
    url = value.strip() if isinstance(value, str) else ""
    try:
        parts = urlsplit(url)
        valid = parts.scheme in {"http", "https"} and bool(parts.netloc)
    except ValueError:
        valid = False
    if not valid:
        raise ValidationFailed(
            "{} invalid field(s)",
            1,
            errors=[field_error(("payload", "url"), "must be an http or https URL")],
        )
    return {"url": url}


@router.post("", status_code=202)
async def submit_job(body: JobSubmit, worker: Worker, request: Request) -> JobSubmitted:
    """Queue a job of a type that has a handler."""
    if body.type not in JOB_SPECS:
        raise ValidationFailed("no handler for job type {}", body.type)
    if body.type in ROUTE_ONLY:
        raise ValidationFailed("job type {} is queued through its own route", body.type)
    payload = body.payload
    if body.type == JobType.DOWNLOAD:
        payload = _download_payload(request, payload)
    return JobSubmitted(job_id=await worker.enqueue(body.type, payload))


@router.get("")
async def list_jobs(
    page: Annotated[tuple[int, Cursor | None], Depends(PAGE)],
    db: Session,
    q: str = Query(""),
) -> Page[JobOut]:
    """List the jobs that match `q`, newest first."""
    size, cursor = page
    terms = (OrderField("createdAt", descending=True),)
    order = format_order_by(terms)
    # A token also answers for the query it was issued for.
    bound = f"{order}|{hashlib.sha256(q.encode()).hexdigest()[:16]}" if q else order
    if cursor is not None:
        if cursor.order_by != bound:
            raise InvalidCursor("pageToken does not match q", error_code=400)
        cursor = dataclasses.replace(cursor, order_by=order)
    stmt = keyset(
        select(Job).where(*job_filters(q, tuple(JobType))),
        columns={"createdAt": Job.created_at.expression},
        terms=terms,
        cursor=cursor,
        id_column=Job.id.expression,
    ).limit(size + 1)
    rows = list((await db.execute(stmt)).scalars())
    kept = rows[:size]
    token = (
        encode_cursor((kept[-1].created_at.isoformat(),), kept[-1].id, bound)
        if len(rows) > size
        else None
    )
    return Page(items=[JobOut.from_job(job) for job in kept], next_page_token=token)


@router.get("/worker")
async def get_worker(worker: Worker) -> WorkerOut:
    """Return the worker's state."""
    return _worker_out(worker)


@router.post("/worker/pause")
async def pause_worker(worker: Worker) -> WorkerOut:
    """Stop the worker starting jobs."""
    worker.set_paused(True)
    return _worker_out(worker)


@router.post("/worker/resume")
async def resume_worker(worker: Worker) -> WorkerOut:
    """Let the worker start jobs, and release jobs held from a previous run."""
    worker.set_paused(False)
    worker.release_held()
    return _worker_out(worker)


@router.get("/{job_id}")
async def get_job(job_id: str, db: Session) -> JobDetail:
    """Return one job with its log."""
    job = await db.get(Job, job_id)
    if job is None:
        raise NotFound("job {} not found", job_id)
    logs = await db.execute(
        select(JobLog).where(JobLog.job_id == job_id).order_by(JobLog.ts, JobLog.id)
    )
    return JobDetail(
        **JobOut.from_job(job).model_dump(),
        log=[
            JobLogOut(ts=r.ts, level=r.level, message=r.message) for r in logs.scalars()
        ],
    )


@router.post("/{job_id}/cancel", status_code=202, response_class=Response)
async def cancel_job(job_id: str, worker: Worker, db: Session) -> Response:
    """Cancel a pending or running job."""
    if not await worker.cancel(job_id):
        if await db.get(Job, job_id) is None:
            raise NotFound("job {} not found", job_id)
        raise DomainConflict("job {} has already finished", job_id)
    return Response(status_code=202)

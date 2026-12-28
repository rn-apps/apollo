"""The event stream: job and status frames over server-sent events (ADR-0008)."""

from __future__ import annotations

from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from datetime import datetime
from typing import Any, Self

from fastapi import APIRouter, Request
from rn_forge.commons.fs.documents import JsonUtils
from rn_forge.fastapi.sse import sse_response
from rn_forge.sqlalchemy import quiet_sql
from rn_forge.sqlalchemy.jobs import JobSnapshot, JobState, job_deltas
from rn_forge.web import WireModel
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sse_starlette import EventSourceResponse, ServerSentEvent

from apollo_api.routes.status import build_status

router = APIRouter(prefix="/v1", tags=["events"])

type StatusSource = Callable[[], Awaitable[Mapping[str, Any]]]


class JobFrame(WireModel):
    """One changed job as a `job` frame shows it."""

    id: str
    type: str
    state: JobState
    progress: int
    progress_note: str | None
    error: str | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None

    @classmethod
    def from_snapshot(cls, snapshot: JobSnapshot) -> Self:
        """Build the frame from a job snapshot."""
        return cls(
            id=snapshot.id,
            type=snapshot.type,
            state=snapshot.state,
            progress=snapshot.progress,
            progress_note=snapshot.progress_note,
            error=snapshot.error,
            created_at=snapshot.created_at,
            started_at=snapshot.started_at,
            finished_at=snapshot.finished_at,
        )


async def event_frames(
    sessions: async_sessionmaker[AsyncSession],
    status: StatusSource,
    *,
    interval: float = 0.5,
) -> AsyncIterator[ServerSentEvent]:
    """Yield a `job` frame per changed job each tick and a `status` frame when the payload changes."""
    last: Mapping[str, Any] | None = None
    tick = 0
    async for snapshots in job_deltas(sessions, interval=interval):
        tick += 1
        for snapshot in snapshots:
            yield ServerSentEvent(
                event="job",
                id=str(tick),
                data=JobFrame.from_snapshot(snapshot).model_dump_json(),
            )
        with quiet_sql():
            payload = await status()
        if payload != last:
            last = payload
            yield ServerSentEvent(
                event="status", id=str(tick), data=JsonUtils.serialize(payload)
            )


@router.get("/events", response_class=EventSourceResponse)
async def stream_events(request: Request) -> EventSourceResponse:
    """Stream job and status frames; every connect starts from the current truth."""

    async def source() -> Mapping[str, Any]:
        return (await build_status(request.app)).model_dump(mode="json")

    return sse_response(event_frames(request.app.state.sessions, source))

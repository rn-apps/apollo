"""The dashboard API: everything Home shows, in one answer (F12.1)."""

from __future__ import annotations

from typing import Final

from fastapi import APIRouter, Request
from rn_forge.sqlalchemy.jobs import Job
from sqlalchemy import select

from apollo_api.platform.db import Session
from apollo_api.routes.jobs import JobOut
from apollo_api.workflows.dashboard import DashboardOut, build_dashboard

router = APIRouter(prefix="/v1/dashboard", tags=["dashboard"])

_JOBS: Final = 5


class DashboardResponse(DashboardOut):
    """The dashboard with the newest jobs."""

    recent_jobs: list[JobOut]


@router.get("", operation_id="dashboardGet")
async def get_dashboard(request: Request, db: Session) -> DashboardResponse:
    """Return the dashboard."""
    state = request.app.state
    dashboard = await build_dashboard(
        sessions=state.sessions, library=state.library, inbox=state.inbox
    )
    jobs = await db.scalars(
        select(Job).order_by(Job.created_at.desc(), Job.id.desc()).limit(_JOBS)
    )
    return DashboardResponse(
        **dict(dashboard), recent_jobs=[JobOut.from_job(job) for job in jobs]
    )

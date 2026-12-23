"""The status route: version, library, worker, tools and capabilities (F1.7)."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import datetime
from importlib.metadata import version

from fastapi import APIRouter, FastAPI, Request
from pydantic import Field
from rn_forge.web import WireModel
from sqlalchemy import func, or_, select

from apollo_api.index.reads import TRACK_COUNT
from apollo_api.media.tools import Health, ToolReport, health_for, probe_tools
from apollo_api.platform.errors import CapabilityUnavailableError
from apollo_api.platform.settings import get_settings
from apollo_api.routes.jobs import WorkerOut
from apollo_api.validation.models import TrackCheck

router = APIRouter(prefix="/v1/status", tags=["status"])


class ToolOut(WireModel):
    """One external tool's availability and version."""

    available: bool
    version: str | None


class CapabilityOut(WireModel):
    """One capability and the reason it is off."""

    available: bool
    reason: str | None


class ChecksOut(WireModel):
    """The library checks and when they were taken."""

    id3v24_enforced: bool = Field(alias="id3v24Enforced")
    library_root_writable: bool
    icloud_sync_library: bool | None
    detected_at: datetime


class StatusOut(WireModel):
    """Everything the status view and the `status` frame show."""

    version: str
    library_root: str
    tracks: int
    errors: int
    worker: WorkerOut
    tools: dict[str, ToolOut]
    capabilities: dict[str, CapabilityOut]
    checks: ChecksOut
    health: Health


async def build_status(app: FastAPI) -> StatusOut:
    """Collect the status payload from the running application."""
    async with app.state.sessions() as db:
        errors = await db.scalar(
            select(func.count())
            .select_from(TrackCheck)
            .where(
                or_(
                    TrackCheck.quality_error.is_not(None),
                    func.json_array_length(TrackCheck.failed_checks) > 0,
                )
            )
        )
    worker = app.state.jobs.status()
    report: ToolReport = app.state.tools
    return StatusOut(
        version=version("apollo-api"),
        library_root=str(get_settings().library_root),
        tracks=await TRACK_COUNT.get(app.state.library),
        errors=errors or 0,
        worker=WorkerOut(state=worker.state, held=worker.held),
        tools={
            name: ToolOut(available=info.available, version=info.version)
            for name, info in report.tools.items()
        },
        capabilities={
            name: CapabilityOut(available=cap.available, reason=cap.reason)
            for name, cap in report.capabilities.items()
        },
        checks=ChecksOut(
            id3v24Enforced=report.checks.id3v24_enforced,
            library_root_writable=report.checks.library_root_writable,
            icloud_sync_library=report.checks.icloud_sync_library,
            detected_at=report.checks.detected_at,
        ),
        health=health_for(report),
    )


@router.get("")
async def get_status(request: Request) -> StatusOut:
    """Return the status payload."""
    return await build_status(request.app)


@router.post("/refresh")
async def refresh_status(request: Request) -> StatusOut:
    """Probe the external tools again and return the status payload."""
    app = request.app
    app.state.tools = await asyncio.to_thread(probe_tools, app.state.runner)
    return await build_status(app)


def require_capability(name: str) -> Callable[[Request], None]:
    """Build a dependency that rejects the request while capability `name` is off."""

    def check(request: Request) -> None:
        capability = request.app.state.tools.capabilities[name]
        if not capability.available:
            raise CapabilityUnavailableError(
                "{} is unavailable: {}", name, capability.reason
            )

    return check

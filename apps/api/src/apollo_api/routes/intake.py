"""The intake API: preview an import from outside the library, then queue its copy (F8.5)."""

from __future__ import annotations

import asyncio
from typing import Final

from fastapi import APIRouter, Request, Response
from rn_forge.sqlalchemy.jobs import JobWorker
from rn_forge.web import ValidationFailed

from apollo_api.jobs.worker import JobType
from apollo_api.platform.settings import get_settings
from apollo_api.routes.jobs import JobSubmitted
from apollo_api.workflows.intake import (
    IntakeFileOut,
    IntakeIn,
    IntakePlanOut,
    plan_intake,
)
from apollo_api.workflows.plans import TargetState, plan_token, require_plan_token

router = APIRouter(prefix="/v1/intake", tags=["intake"])

PREVIEW_LIMIT: Final = 200


@router.post(
    "/onboard",
    operation_id="intakeCreate",
    responses={
        202: {"model": JobSubmitted, "description": "The intake job is queued."}
    },
)
async def create_intake(
    request: Request, response: Response, body: IntakeIn
) -> IntakePlanOut | JobSubmitted:
    """Preview the audio files under the paths, or queue their copy against the plan's token."""
    plan = await asyncio.to_thread(plan_intake, body.paths, get_settings())
    token = plan_token(
        "intake.onboard",
        body.model_dump(by_alias=True),
        [TargetState(0, str(c.source), c.mtime_ns, None) for c in plan.copies],
    )
    if body.dry_run:
        return IntakePlanOut(
            files=[
                IntakeFileOut(path=str(c.source), size=c.size)
                for c in plan.copies[:PREVIEW_LIMIT]
            ],
            file_count=len(plan.copies),
            total_size=sum(c.size for c in plan.copies),
            truncated=len(plan.copies) > PREVIEW_LIMIT,
            plan_token=token,
        )
    require_plan_token(token, body.plan_token)
    if not plan.copies:
        raise ValidationFailed("there are no audio files to import")
    worker: JobWorker = request.app.state.jobs
    job_id = await worker.enqueue(
        JobType.INTAKE,
        {
            "folder": plan.folder,
            "files": [
                {"source": str(c.source), "target": c.target} for c in plan.copies
            ],
        },
    )
    response.status_code = 202
    return JobSubmitted(job_id=job_id)

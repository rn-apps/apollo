"""The dry run and apply shared by the track and inbox replace routes."""

from __future__ import annotations

import asyncio
from pathlib import Path

from fastapi import Request, Response
from rn_forge.sqlalchemy.jobs import JobWorker
from rn_forge.web import DomainConflict

from apollo_api.jobs.worker import JobType
from apollo_api.platform.settings import get_settings
from apollo_api.routes.jobs import JobSubmitted
from apollo_api.routes.status import require_capability
from apollo_api.workflows.plans import plan_token, require_plan_token
from apollo_api.workflows.replacement import ReplaceIn, ReplacePlanOut, plan_replace


async def replace_response(
    request: Request,
    response: Response,
    body: ReplaceIn,
    *,
    op: str,
    token_body: dict[str, object],
    item_id: int | None,
    path: str,
    current: Path,
) -> ReplacePlanOut | JobSubmitted:
    """Preview the replacement of `current`, or queue it against the plan's token."""
    if body.source_url is not None:
        require_capability("download")(request)
    item, refusals, candidate, states = await asyncio.to_thread(
        plan_replace,
        item_id or 0,
        path,
        current,
        body,
        get_settings(),
        request.app.state.runner,
    )
    token = plan_token(op, token_body, states)
    if body.dry_run:
        return ReplacePlanOut(
            items=[] if refusals else [item],
            refusals=refusals,
            affected=0 if refusals else 1,
            truncated=False,
            plan_token=token,
            candidate=candidate,
        )
    require_plan_token(token, body.plan_token)
    if refusals:
        raise DomainConflict("{}", refusals[0].message)
    worker: JobWorker = request.app.state.jobs
    job_id = await worker.enqueue(
        JobType.REPLACE,
        {
            "id": item_id,
            "path": path if item_id is None else None,
            "current": states[0].mtime_ns,
            "sourcePath": body.source_path,
            "sourceMtimeNs": None if body.source_url else states[1].mtime_ns,
            "sourceUrl": body.source_url,
            "force": body.force,
        },
    )
    response.status_code = 202
    return JobSubmitted(job_id=job_id)

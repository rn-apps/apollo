"""The proposals API: tags suggested for staged files and tracks (F9.4)."""

from __future__ import annotations

from fastapi import APIRouter, Request

from apollo_api.platform.settings import get_settings
from apollo_api.workflows.proposals import ProposalsIn, ProposalsOut, propose

router = APIRouter(prefix="/v1/proposals", tags=["proposals"])


@router.post("", operation_id="proposalsCreate")
async def create_proposals(request: Request, body: ProposalsIn) -> ProposalsOut:
    """Propose tags from filename, `.info.json` and path; nothing is written."""
    return await propose(
        body,
        inbox=request.app.state.inbox,
        library=request.app.state.library,
        settings=get_settings(),
    )

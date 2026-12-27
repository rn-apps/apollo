"""The inbox API: the files staged for import (F8.1)."""

from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, Query, Request, Response
from fastapi.responses import FileResponse
from rn_forge.web import (
    DEFAULT_PAGE_SIZE_PARAM,
    DEFAULT_PAGE_TOKEN_PARAM,
    NotFound,
    ValidationFailed,
    clamp_page_size,
)

from apollo_api.index.paging import decode_page_token, encode_page_token
from apollo_api.media.artwork import ArtworkSize
from apollo_api.platform.errors import WriteFailedError
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import get_settings
from apollo_api.routes.artwork import artwork_response
from apollo_api.routes.audio import audio_response
from apollo_api.validation.check import CheckState, RequiredTag
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.inbox import (
    InboxDetailOut,
    InboxFileOut,
    InboxFiles,
    InboxPage,
    count_checks,
    list_inbox,
)
from apollo_api.workflows.inbox_edit import (
    STAGED_FIELDS,
    InboxApplyOut,
    InboxChange,
    InboxCleanIn,
    InboxEditIn,
    InboxPlanOut,
    apply_change,
    plan_inbox_clean,
    plan_inbox_edit,
)
from apollo_api.workflows.plans import plan_token, require_plan_token
from apollo_api.workflows.tracks import validate_changes

router = APIRouter(prefix="/v1/inbox", tags=["inbox"])


@router.get("", operation_id="inboxList")
async def get_inbox(
    request: Request,
    page_size: int | None = Query(
        None,
        alias=DEFAULT_PAGE_SIZE_PARAM,
        description="Requested page size. Above 500 it is clamped to 500.",
    ),
    page_token: str | None = Query(
        None,
        alias=DEFAULT_PAGE_TOKEN_PARAM,
        description="The previous page's `nextPageToken`. Absent for the first page.",
    ),
    q: str = Query(""),
    sort: str | None = Query(None),
    state: Annotated[CheckState | None, Query()] = None,
    missing: Annotated[RequiredTag | None, Query()] = None,
) -> InboxPage:
    """List staged files, filtered by words and check and sorted by one field."""
    inbox: InboxFiles = request.app.state.inbox
    # Unfiltered tokens stay bound to `q` alone.
    bound = (
        f"state={state or ''}\0missing={missing or ''}\0{q}" if state or missing else q
    )
    size = clamp_page_size(page_size, default=100, cap=500)
    offset = decode_page_token(page_token, bound, sort) if page_token is not None else 0
    files = await asyncio.to_thread(inbox.all)
    rows = await asyncio.to_thread(
        list_inbox, files, q=q, sort=sort, state=state, missing=missing
    )
    window = rows[offset : offset + size]
    end = offset + len(window)
    token = encode_page_token(end, bound, sort) if end < len(rows) else None
    states, lacking = count_checks(files)
    return InboxPage(
        items=[InboxFileOut.model_validate(row) for row in window],
        next_page_token=token,
        total_size=len(rows),
        states=states,
        missing=lacking,
    )


@router.get("/probe", operation_id="inboxProbe")
async def probe_inbox_file(request: Request, path: str = Query()) -> InboxDetailOut:
    """Return one staged file with all its tags."""
    inbox: InboxFiles = request.app.state.inbox
    return await asyncio.to_thread(inbox.get, path)


@router.get("/audio", operation_id="inboxAudio")
async def get_inbox_audio(request: Request, path: str = Query()) -> FileResponse:
    """Stream a staged file; `Range` is answered with 206."""
    inbox: InboxFiles = request.app.state.inbox
    file = await asyncio.to_thread(inbox.resolve, path)
    return audio_response(file)


@router.get(
    "/artwork",
    operation_id="inboxArtwork",
    response_class=Response,
    responses={304: {"description": "Not modified"}},
)
async def get_inbox_artwork(
    request: Request, path: str = Query(), size: ArtworkSize | None = None
) -> Response:
    """Answer a staged file's embedded picture, or a thumbnail of it."""
    inbox: InboxFiles = request.app.state.inbox
    file = await asyncio.to_thread(inbox.resolve, path)
    response = await artwork_response(request, file, size)
    if response is None:
        raise NotFound("inbox file {} has no artwork", path)
    return response


def _preview(change: InboxChange, affected: int, token: str) -> InboxPlanOut:
    """Return the dry run's answer for one staged file."""
    return InboxPlanOut(
        items=[change.item] if change.item else [],
        refusals=[],
        affected=affected,
        truncated=False,
        plan_token=token,
    )


async def _apply(
    request: Request, op: AuditOp, change: InboxChange, path: str
) -> InboxApplyOut:
    """Apply one staged file's change as its own batch and read the file again."""
    async with AuditBatch(request.app.state.sessions) as batch:
        error = await apply_change(batch, op, change, settings=get_settings())
    if error is not None:
        raise WriteFailedError("inbox file {} could not be written", path)
    inbox: InboxFiles = request.app.state.inbox
    file = await asyncio.to_thread(inbox.get, path)
    return InboxApplyOut(batch_id=batch.id, file=file)


@router.post("/edit", operation_id="inboxEdit")
async def edit_inbox_file(
    request: Request, body: InboxEditIn
) -> InboxPlanOut | InboxApplyOut:
    """Dry-run a staged file's tag edit into a plan, or apply it against the token."""
    errors = validate_changes(body.changes, STAGED_FIELDS)
    if errors:
        raise ValidationFailed("{} invalid field(s)", len(errors), errors=errors)
    inbox: InboxFiles = request.app.state.inbox
    change = await asyncio.to_thread(plan_inbox_edit, inbox, body.path, body.changes)
    token = plan_token("inbox.edit", body.model_dump(by_alias=True), [change.state])
    if body.dry_run:
        return _preview(change, 1 if change.item else 0, token)
    require_plan_token(token, body.plan_token)
    return await _apply(request, AuditOp.TAG_WRITE, change, body.path)


@router.post("/clean-tags", operation_id="inboxCleanTags")
async def clean_inbox_file(
    request: Request, body: InboxCleanIn
) -> InboxPlanOut | InboxApplyOut:
    """Dry-run a staged file's native tag clean into a plan, or apply it."""
    inbox: InboxFiles = request.app.state.inbox
    change = await asyncio.to_thread(plan_inbox_clean, inbox, body.path)
    token = plan_token(
        "inbox.clean-tags", body.model_dump(by_alias=True), [change.state]
    )
    if body.dry_run:
        return _preview(change, len(change.item.after) if change.item else 0, token)
    require_plan_token(token, body.plan_token)
    return await _apply(request, AuditOp.FILE_REPLACE, change, body.path)

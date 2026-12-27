"""The inbox API: the files staged for import (F8.1)."""

from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import FileResponse
from rn_forge.web import NotFound, Page

from apollo_api.index.paging import (
    BeetsPageRequest,
    beets_page_params,
    encode_page_token,
)
from apollo_api.media.artwork import ArtworkSize
from apollo_api.routes.artwork import artwork_response
from apollo_api.routes.audio import audio_response
from apollo_api.workflows.inbox import (
    InboxDetailOut,
    InboxFileOut,
    InboxFiles,
    list_inbox,
)

router = APIRouter(prefix="/v1/inbox", tags=["inbox"])

PAGE = beets_page_params()


@router.get("", operation_id="inboxList")
async def get_inbox(
    request: Request, page: Annotated[BeetsPageRequest, Depends(PAGE)]
) -> Page[InboxFileOut]:
    """List staged files, optionally filtered by words and sorted by one field."""
    inbox: InboxFiles = request.app.state.inbox
    rows = await asyncio.to_thread(
        lambda: list_inbox(inbox.all(), q=page.query, sort=page.sort)
    )
    window = rows[page.offset : page.offset + page.size]
    end = page.offset + len(window)
    token = encode_page_token(end, page.query, page.sort) if end < len(rows) else None
    return Page(
        items=[InboxFileOut.model_validate(row) for row in window],
        next_page_token=token,
        total_size=len(rows),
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

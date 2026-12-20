"""The track API: page through the beets index and read one track (ADR-0020)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request
from rn_forge.web import NotFound, Page

from apollo_api.index.actor import LibraryActor
from apollo_api.index.dto import TrackOut
from apollo_api.index.paging import (
    BeetsPageRequest,
    beets_page_params,
    encode_page_token,
)
from apollo_api.index.reads import get_track, list_tracks

router = APIRouter(prefix="/v1/tracks", tags=["tracks"])

PAGE = beets_page_params()


@router.get("")
async def list_tracks_page(
    request: Request, page: Annotated[BeetsPageRequest, Depends(PAGE)]
) -> Page[TrackOut]:
    """List tracks matching a beets query, in beets sort order."""
    library: LibraryActor = request.app.state.library
    items, total = await library.run(lambda lib: list_tracks(lib, page))
    end = page.offset + len(items)
    token = encode_page_token(end, page.query, page.sort) if end < total else None
    return Page(items=items, next_page_token=token, total_size=total)


@router.get("/{track_id}")
async def get_track_by_id(request: Request, track_id: int) -> TrackOut:
    """Return one track."""
    library: LibraryActor = request.app.state.library
    track = await library.run(lambda lib: get_track(lib, track_id))
    if track is None:
        raise NotFound("track {} not found", track_id)
    return track

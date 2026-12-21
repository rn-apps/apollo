"""The track API: page through the beets index and read one track (ADR-0020)."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Annotated, Final

from fastapi import APIRouter, Depends, Request
from fastapi.responses import FileResponse
from rn_forge.commons import AppException
from rn_forge.commons.fs.paths import PathUtils
from rn_forge.web import NotFound, Page

from apollo_api.index.actor import LibraryActor
from apollo_api.index.dto import TrackOut
from apollo_api.index.paging import (
    BeetsPageRequest,
    beets_page_params,
    encode_page_token,
)
from apollo_api.index.reads import get_track, list_tracks
from apollo_api.platform.errors import FileMissingError
from apollo_api.platform.settings import get_settings

router = APIRouter(prefix="/v1/tracks", tags=["tracks"])

PAGE = beets_page_params()

AUDIO_TYPES: Final = {".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".flac": "audio/flac"}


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


def _audio_path(track_id: int, indexed: str) -> Path:
    """Resolve the indexed path inside the library root, which must still be a file."""
    try:
        path = PathUtils.assert_within(get_settings().library_root, indexed)
    except AppException as exc:
        raise NotFound("track {} not found", track_id) from exc
    if not path.is_file():
        raise FileMissingError("track {} has no file on disk", track_id)
    return path


@router.get("/{track_id:int}/audio")
async def get_track_audio(request: Request, track_id: int) -> FileResponse:
    """Stream the track's audio file; `Range` is answered with 206."""
    library: LibraryActor = request.app.state.library
    track = await library.run(lambda lib: get_track(lib, track_id))
    if track is None:
        raise NotFound("track {} not found", track_id)
    path = await asyncio.to_thread(_audio_path, track_id, track.path)
    return FileResponse(
        path,
        media_type=AUDIO_TYPES.get(path.suffix.lower(), "application/octet-stream"),
    )

"""The album API: albums derived from the beets index (F5.3)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request
from rn_forge.web import NotFound, Page, ValidationFailed

from apollo_api.index.actor import LibraryActor
from apollo_api.index.albums import (
    ALBUM_SORTS,
    ALBUMS,
    AlbumOut,
    albums_from_items,
    sort_albums,
)
from apollo_api.index.dto import TrackOut
from apollo_api.index.paging import (
    BeetsPageRequest,
    beets_page_params,
    encode_page_token,
)
from apollo_api.index.reads import page_members, query_items

router = APIRouter(prefix="/v1/albums", tags=["albums"])

PAGE = beets_page_params()


@router.get("")
async def list_albums(
    request: Request, page: Annotated[BeetsPageRequest, Depends(PAGE)]
) -> Page[AlbumOut]:
    """List albums, optionally only those with tracks matching a beets query."""
    sort = page.sort or "albumartist+"
    if sort not in ALBUM_SORTS:
        raise ValidationFailed(
            "sort {} is not one of {}", page.sort, ", ".join(ALBUM_SORTS)
        )
    library: LibraryActor = request.app.state.library
    if page.query:
        albums = await library.run(
            lambda lib: albums_from_items(query_items(lib, page.query))
        )
    else:
        albums = list((await ALBUMS.get(library)).albums)
    ordered = sort_albums(albums, sort)
    window = ordered[page.offset : page.offset + page.size]
    end = page.offset + len(window)
    token = (
        encode_page_token(end, page.query, page.sort) if end < len(ordered) else None
    )
    return Page(items=window, next_page_token=token, total_size=len(ordered))


@router.get("/{album_id}")
async def get_album(request: Request, album_id: str) -> AlbumOut:
    """Return one album, described by all of its tracks."""
    library: LibraryActor = request.app.state.library
    album = (await ALBUMS.get(library)).by_id.get(album_id)
    if album is None:
        raise NotFound("album {} not found", album_id)
    return album


@router.get("/{album_id}/tracks", operation_id="albumTracksList")
async def list_album_tracks(
    request: Request,
    album_id: str,
    page: Annotated[BeetsPageRequest, Depends(PAGE)],
) -> Page[TrackOut]:
    """List an album's tracks, by disc then track unless a sort is given."""
    library: LibraryActor = request.app.state.library
    members = (await ALBUMS.get(library)).members.get(album_id)
    if members is None:
        raise NotFound("album {} not found", album_id)
    items, total = await library.run(lambda lib: page_members(lib, members, page))
    end = page.offset + len(items)
    token = encode_page_token(end, page.query, page.sort) if end < total else None
    return Page(items=items, next_page_token=token, total_size=total)

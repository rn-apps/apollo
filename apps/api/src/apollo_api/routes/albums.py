"""The album API: albums derived from the beets index (F5.3)."""

from __future__ import annotations

import asyncio
import hashlib
from pathlib import Path
from typing import Annotated, Final
from uuid import uuid4

from beets.library import Library
from fastapi import APIRouter, Depends, File, Form, Request, Response, UploadFile
from rn_forge.sqlalchemy.jobs import JobWorker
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
from apollo_api.jobs.worker import JobType
from apollo_api.platform.errors import FileMissingError
from apollo_api.platform.settings import get_settings
from apollo_api.routes.artwork import artwork_source
from apollo_api.routes.jobs import JobSubmitted
from apollo_api.routes.status import require_capability
from apollo_api.workflows.artwork import plan_item_artwork
from apollo_api.workflows.plans import (
    PlanItemOut,
    PlanOut,
    RefusalOut,
    TargetState,
    plan_token,
    require_plan_token,
)

router = APIRouter(prefix="/v1/albums", tags=["albums"])

PAGE = beets_page_params()

PREVIEW_LIMIT: Final = 200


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


def _stage(data: bytes) -> Path:
    """Write the picture where its job will read it, and return the file."""
    uploads = get_settings().cache_path / "uploads"
    uploads.mkdir(parents=True, exist_ok=True)
    path = uploads / uuid4().hex
    path.write_bytes(data)
    return path


@router.put(
    "/{album_id}/artwork",
    operation_id="albumArtworkPut",
    dependencies=[Depends(require_capability("library_mutation"))],
    responses={
        202: {"model": JobSubmitted, "description": "The artwork job is queued."}
    },
)
async def put_album_artwork(
    request: Request,
    response: Response,
    album_id: str,
    file: Annotated[UploadFile | None, File()] = None,
    url: Annotated[str | None, Form()] = None,
    dry_run: Annotated[bool, Form(alias="dryRun")] = True,
    plan_token_: Annotated[str | None, Form(alias="planToken")] = None,
) -> PlanOut | JobSubmitted:
    """Preview one picture on every track of an album, or queue it as an `artwork` job against the plan's token."""
    if url is not None:
        require_capability("artwork_url")(request)
    library: LibraryActor = request.app.state.library
    members = (await ALBUMS.get(library)).members.get(album_id)
    if members is None:
        raise NotFound("album {} not found", album_id)
    data = await artwork_source(request, file, url)

    def plan(
        lib: Library,
    ) -> tuple[list[PlanItemOut], list[RefusalOut], list[TargetState]]:
        items: list[PlanItemOut] = []
        refusals: list[RefusalOut] = []
        states: list[TargetState] = []
        for track_id in members:
            try:
                item, state = plan_item_artwork(lib, track_id, data, url)
            except FileMissingError as exc:
                refusals.append(
                    RefusalOut(id=track_id, code="file-missing", message=str(exc))
                )
                continue
            states.append(state)
            if item:
                items.append(item)
        return items, refusals, states

    items, refusals, states = await library.run(plan)
    digest = hashlib.sha256(data).hexdigest()
    token = plan_token(
        "albums.artwork", {"id": album_id, "digest": digest, "url": url}, states
    )
    if dry_run:
        return PlanOut(
            items=items[:PREVIEW_LIMIT],
            refusals=refusals,
            affected=len(items),
            truncated=len(items) > PREVIEW_LIMIT,
            plan_token=token,
        )
    require_plan_token(token, plan_token_)
    upload = await asyncio.to_thread(_stage, data)
    worker: JobWorker = request.app.state.jobs
    job_id = await worker.enqueue(
        JobType.ARTWORK,
        {"ids": [item.id for item in items], "upload": str(upload), "url": url},
    )
    response.status_code = 202
    return JobSubmitted(job_id=job_id)

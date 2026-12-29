"""The track API: page through the beets index and read one track (ADR-0020)."""

from __future__ import annotations

import asyncio
import hashlib
from functools import partial
from pathlib import Path
from typing import Annotated, Final

from beets.library import Library
from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    Query,
    Request,
    Response,
    UploadFile,
)
from fastapi.responses import FileResponse
from rn_forge.commons import AppException
from rn_forge.commons.fs.paths import PathUtils
from rn_forge.sqlalchemy.jobs import JobWorker
from rn_forge.web import (
    DEFAULT_PAGE_SIZE_PARAM,
    DEFAULT_PAGE_TOKEN_PARAM,
    DomainConflict,
    NotFound,
    Page,
    ValidationFailed,
    clamp_page_size,
)

from apollo_api.index.actor import LibraryActor
from apollo_api.index.dto import TrackOut, track_out
from apollo_api.index.facets import FACETS
from apollo_api.index.fields import FIELD_DESCRIPTORS
from apollo_api.index.paging import (
    BeetsPageRequest,
    decode_page_token,
    encode_page_token,
)
from apollo_api.index.reads import get_track, list_tracks, page_members
from apollo_api.index.snapshot import invalidate_all
from apollo_api.jobs.worker import JobType
from apollo_api.media.artwork import ArtworkSize
from apollo_api.media.ffmpeg import AudioError, probe_audio
from apollo_api.platform.errors import FileMissingError, WriteFailedError
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import get_settings
from apollo_api.routes.artwork import artwork_response, artwork_source
from apollo_api.routes.audio import audio_response
from apollo_api.routes.jobs import JobSubmitted
from apollo_api.routes.replace import replace_response
from apollo_api.routes.status import require_capability
from apollo_api.validation.library import TrackCheckOut
from apollo_api.workflows.annotations import follow_renames
from apollo_api.workflows.artwork import apply_item_artwork, plan_item_artwork
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.bulk_edit import (
    BulkEditIn,
    plan_bulk_edit,
    validate_operations,
)
from apollo_api.workflows.checks import check_one, recheck
from apollo_api.workflows.clean_tags import CleanTagsIn, apply_clean, plan_clean
from apollo_api.workflows.common_tags import CommonTagsOut, common_tags
from apollo_api.workflows.edit_apply import apply_item
from apollo_api.workflows.plans import (
    PlanOut,
    TargetState,
    plan_token,
    require_plan_token,
)
from apollo_api.workflows.replacement import (
    ReplaceIn,
    ReplacePlanOut,
    check_source,
)
from apollo_api.workflows.scope import TrackScope, scope_items
from apollo_api.workflows.tracks import (
    ApplyOut,
    TrackPatch,
    plan_track_edit,
    validate_changes,
)
from apollo_api.workflows.trim import TrimIn, bounds, trim_item

router = APIRouter(prefix="/v1/tracks", tags=["tracks"])

PREVIEW_LIMIT: Final = 200


@router.get("")
async def list_tracks_page(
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
    genre: str | None = Query(None),
    artist: str | None = Query(None),
) -> Page[TrackOut]:
    """List tracks matching a beets query and an exact genre and album artist."""
    library: LibraryActor = request.app.state.library
    genre = genre if genre and genre.strip() else ""
    artist = artist if artist and artist.strip() else ""
    # Unfiltered tokens stay bound to `q` alone.
    bound = f"genre={genre}\0artist={artist}\0{q}" if genre or artist else q
    size = clamp_page_size(page_size, default=100, cap=500)
    offset = decode_page_token(page_token, bound, sort) if page_token is not None else 0
    page = BeetsPageRequest(size=size, offset=offset, query=q, sort=sort)
    selected = [
        (await FACETS[field].get(library)).members.get(value, ())
        for field, value in (("genres", genre), ("albumartist", artist))
        if value
    ]
    if selected:
        first, *rest = selected
        allowed = [set(ids) for ids in rest]
        members = [i for i in first if all(i in ids for ids in allowed)]
        items, total = await library.run(lambda lib: page_members(lib, members, page))
    else:
        items, total = await library.run(lambda lib: list_tracks(lib, page))
    end = offset + len(items)
    token = encode_page_token(end, bound, sort) if end < total else None
    return Page(items=items, next_page_token=token, total_size=total)


@router.post("/common-tags", operation_id="commonTagsCreate")
async def create_common_tags(request: Request, body: TrackScope) -> CommonTagsOut:
    """Say which tag values a selection shares, mixes or lacks."""

    def read(lib: Library) -> CommonTagsOut:
        tracks = [
            track_out(item).model_dump(by_alias=False)
            for item in scope_items(lib, body)
        ]
        return common_tags(tracks, FIELD_DESCRIPTORS)

    library: LibraryActor = request.app.state.library
    return await library.run(read)


@router.post(
    "/bulk-edit",
    operation_id="bulkEditCreate",
    dependencies=[Depends(require_capability("library_mutation"))],
    responses={
        202: {"model": JobSubmitted, "description": "The bulk edit job is queued."}
    },
)
async def create_bulk_edit(
    request: Request, response: Response, body: BulkEditIn
) -> PlanOut | JobSubmitted:
    """Preview tag operations over a selection, or queue them as a `bulk_edit` job against the plan's token."""
    errors = validate_operations(body.operations)
    if errors:
        raise ValidationFailed("{} invalid field(s)", len(errors), errors=errors)
    library: LibraryActor = request.app.state.library
    plan = await library.run(
        lambda lib: plan_bulk_edit(lib, scope_items(lib, body), body.operations)
    )
    token = plan_token("tracks.bulk-edit", body.model_dump(by_alias=True), plan.states)
    if body.dry_run:
        return PlanOut(
            items=plan.items[:PREVIEW_LIMIT],
            refusals=plan.refusals,
            affected=len(plan.items),
            truncated=len(plan.items) > PREVIEW_LIMIT,
            plan_token=token,
        )
    require_plan_token(token, body.plan_token)
    worker: JobWorker = request.app.state.jobs
    # The previewed tracks, not the query: a later run could select others.
    job_id = await worker.enqueue(
        JobType.BULK_EDIT,
        {
            "ids": [item.id for item in plan.items],
            "operations": [
                o.model_dump(mode="json", exclude_defaults=True)
                for o in body.operations
            ],
        },
    )
    response.status_code = 202
    return JobSubmitted(job_id=job_id)


@router.get("/{track_id}")
async def get_track_by_id(request: Request, track_id: int) -> TrackOut:
    """Return one track."""
    library: LibraryActor = request.app.state.library
    track = await library.run(lambda lib: get_track(lib, track_id))
    if track is None:
        raise NotFound("track {} not found", track_id)
    return track


def _media_path(track_id: int, indexed: str) -> Path:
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
    path = await asyncio.to_thread(_media_path, track_id, track.path)
    return audio_response(path)


@router.get("/{track_id:int}/check", operation_id="tracksCheck")
async def get_track_check(request: Request, track_id: int) -> TrackCheckOut:
    """Check the track's file now; the cached results are left alone."""
    result = await check_one(
        track_id,
        library=request.app.state.library,
        runner=request.app.state.runner,
        settings=get_settings(),
    )
    if result is None:
        raise NotFound("track {} not found", track_id)
    return result


@router.get(
    "/{track_id:int}/artwork",
    operation_id="artworkGet",
    response_class=Response,
    responses={304: {"description": "Not modified"}},
)
async def get_track_artwork(
    request: Request, track_id: int, size: ArtworkSize | None = None
) -> Response:
    """Answer the track's embedded picture, or a thumbnail of it."""
    library: LibraryActor = request.app.state.library
    track = await library.run(lambda lib: get_track(lib, track_id))
    if track is None:
        raise NotFound("track {} not found", track_id)
    path = await asyncio.to_thread(_media_path, track_id, track.path)
    response = await artwork_response(request, path, size)
    if response is None:
        raise NotFound("track {} has no artwork", track_id)
    return response


async def _change_artwork(
    request: Request,
    track_id: int,
    data: bytes | None,
    *,
    url: str | None,
    dry_run: bool,
    token_given: str | None,
) -> PlanOut | ApplyOut:
    library: LibraryActor = request.app.state.library
    try:
        item, state = await library.run(
            partial(plan_item_artwork, item_id=track_id, data=data, url=url)
        )
    except LookupError as exc:
        raise NotFound("track {} not found", track_id) from exc
    digest = None if data is None else hashlib.sha256(data).hexdigest()
    token = plan_token(
        "tracks.artwork", {"id": track_id, "digest": digest, "url": url}, [state]
    )
    if dry_run:
        return PlanOut(
            items=[item] if item else [],
            refusals=[],
            affected=1 if item else 0,
            truncated=False,
            plan_token=token,
        )
    require_plan_token(token, token_given)
    error: str | None = None
    async with AuditBatch(request.app.state.sessions) as batch:
        if item:
            error = await apply_item_artwork(
                batch,
                item,
                data,
                url=url,
                library=library,
                settings=get_settings(),
            )
    if item:
        await _recheck(request, track_id)
    invalidate_all()
    if error is not None:
        raise WriteFailedError("track {} could not be written", track_id)
    track = await library.run(lambda lib: get_track(lib, track_id))
    assert track is not None
    return ApplyOut(batch_id=batch.id, track=track)


@router.put(
    "/{track_id:int}/artwork",
    operation_id="artworkPut",
    dependencies=[Depends(require_capability("library_mutation"))],
)
async def put_track_artwork(
    request: Request,
    track_id: int,
    file: Annotated[UploadFile | None, File()] = None,
    url: Annotated[str | None, Form()] = None,
    dry_run: Annotated[bool, Form(alias="dryRun")] = True,
    plan_token_: Annotated[str | None, Form(alias="planToken")] = None,
) -> PlanOut | ApplyOut:
    """Dry-run replacing the embedded picture, or apply it against the plan's token."""
    if url is not None:
        require_capability("artwork_url")(request)
    data = await artwork_source(request, file, url)
    return await _change_artwork(
        request, track_id, data, url=url, dry_run=dry_run, token_given=plan_token_
    )


@router.delete(
    "/{track_id:int}/artwork",
    operation_id="artworkDelete",
    dependencies=[Depends(require_capability("library_mutation"))],
)
async def delete_track_artwork(
    request: Request,
    track_id: int,
    dry_run: Annotated[bool, Query(alias="dryRun")] = True,
    plan_token_: Annotated[str | None, Query(alias="planToken")] = None,
) -> PlanOut | ApplyOut:
    """Dry-run removing the embedded picture, or apply it against the plan's token."""
    return await _change_artwork(
        request, track_id, None, url=None, dry_run=dry_run, token_given=plan_token_
    )


async def _recheck(request: Request, track_id: int) -> None:
    await recheck(
        [track_id],
        sessions=request.app.state.sessions,
        library=request.app.state.library,
        runner=request.app.state.runner,
        settings=get_settings(),
    )


@router.patch(
    "/{track_id:int}",
    operation_id="tracksPatch",
    dependencies=[Depends(require_capability("library_mutation"))],
)
async def patch_track(
    request: Request, track_id: int, body: TrackPatch
) -> PlanOut | ApplyOut:
    """Dry-run a tag edit into a plan, or apply it against the plan's token."""
    errors = validate_changes(body.changes)
    if errors:
        raise ValidationFailed("{} invalid field(s)", len(errors), errors=errors)
    library: LibraryActor = request.app.state.library
    try:
        plan = await library.run(
            partial(plan_track_edit, item_id=track_id, changes=body.changes)
        )
    except LookupError as exc:
        raise NotFound("track {} not found", track_id) from exc
    token = plan_token("tracks.patch", body.model_dump(by_alias=True), [plan.state])
    if body.dry_run:
        return PlanOut(
            items=[plan.item] if plan.item else [],
            refusals=[plan.refusal] if plan.refusal else [],
            affected=1 if plan.item else 0,
            truncated=False,
            plan_token=token,
        )
    require_plan_token(token, body.plan_token)
    if plan.refusal:
        raise DomainConflict("{}", plan.refusal.message)
    error: str | None = None
    async with AuditBatch(request.app.state.sessions) as batch:
        if plan.item:
            error = await apply_item(
                batch,
                plan.item,
                sessions=request.app.state.sessions,
                library=library,
                settings=get_settings(),
            )
            if error is None:
                await follow_renames(
                    batch,
                    [plan.item],
                    sessions=request.app.state.sessions,
                    library=library,
                    settings=get_settings(),
                )
    if plan.item:
        await _recheck(request, track_id)
    invalidate_all()
    if error is not None:
        raise WriteFailedError("track {} could not be written", track_id)
    track = await library.run(lambda lib: get_track(lib, track_id))
    assert track is not None
    return ApplyOut(batch_id=batch.id, track=track)


@router.post(
    "/{track_id:int}/clean-tags",
    operation_id="cleanTagsCreate",
    dependencies=[Depends(require_capability("library_mutation"))],
)
async def create_clean_tags(
    request: Request, track_id: int, body: CleanTagsIn
) -> PlanOut | ApplyOut:
    """Dry-run a native tag clean into a plan, or apply it against the plan's token."""
    library: LibraryActor = request.app.state.library
    try:
        plan = await library.run(partial(plan_clean, item_id=track_id))
    except LookupError as exc:
        raise NotFound("track {} not found", track_id) from exc
    token = plan_token(
        "tracks.clean-tags",
        {**body.model_dump(by_alias=True), "id": track_id},
        [plan.state],
    )
    if body.dry_run:
        return PlanOut(
            items=[plan.item] if plan.item else [],
            refusals=[],
            affected=len(plan.item.after) if plan.item else 0,
            truncated=False,
            plan_token=token,
        )
    require_plan_token(token, body.plan_token)
    async with AuditBatch(request.app.state.sessions) as batch:
        if plan.item:
            path = plan.item.path
            async with batch.step(
                AuditOp.FILE_REPLACE,
                item_id=track_id,
                path_before=path,
                path_after=path,
                tags_before=plan.item.before,
                tags_after=plan.item.after,
            ) as step:
                await library.run(
                    partial(
                        apply_clean,
                        item_id=track_id,
                        path=Path(path),
                        batch_id=batch.id,
                        step=step,
                        settings=get_settings(),
                    )
                )
    if plan.item:
        await _recheck(request, track_id)
    invalidate_all()
    if batch.failed:
        raise WriteFailedError("track {} could not be written", track_id)
    track = await library.run(lambda lib: get_track(lib, track_id))
    assert track is not None
    return ApplyOut(batch_id=batch.id, track=track)


@router.post(
    "/{track_id:int}/trim",
    operation_id="trimCreate",
    dependencies=[
        Depends(require_capability("trim")),
        Depends(require_capability("library_mutation")),
    ],
    responses={202: {"model": JobSubmitted, "description": "The trim job is queued."}},
)
async def create_trim(
    request: Request, response: Response, track_id: int, body: TrimIn
) -> PlanOut | JobSubmitted:
    """Preview a trim, or queue it as a `trim` job against the plan's token."""
    library: LibraryActor = request.app.state.library
    track = await library.run(lambda lib: get_track(lib, track_id))
    if track is None:
        raise NotFound("track {} not found", track_id)
    path = await asyncio.to_thread(_media_path, track_id, track.path)
    mtime_ns = path.stat().st_mtime_ns
    try:
        probe = await asyncio.to_thread(probe_audio, path, request.app.state.runner)
    except AudioError as exc:
        raise DomainConflict("track {} cannot be read: {}", track_id, str(exc)) from exc
    start, end = bounds(body.start_seconds, body.end_seconds, probe.duration)
    item = trim_item(track_id, str(path), probe, start, end)
    token = plan_token(
        "tracks.trim",
        {**body.model_dump(by_alias=True), "id": track_id},
        [TargetState(track_id, str(path), mtime_ns, None)],
    )
    if body.dry_run:
        return PlanOut(
            items=[item] if item else [],
            refusals=[],
            affected=1 if item else 0,
            truncated=False,
            plan_token=token,
        )
    require_plan_token(token, body.plan_token)
    if item is None:
        raise ValidationFailed("nothing to trim")
    worker: JobWorker = request.app.state.jobs
    job_id = await worker.enqueue(
        JobType.TRIM,
        {
            "id": track_id,
            "path": None,
            "start": start,
            "end": end,
            "mtimeNs": mtime_ns,
        },
    )
    response.status_code = 202
    return JobSubmitted(job_id=job_id)


@router.post(
    "/{track_id:int}/replace",
    operation_id="replaceCreate",
    dependencies=[
        Depends(require_capability("replace")),
        Depends(require_capability("library_mutation")),
    ],
    responses={
        202: {"model": JobSubmitted, "description": "The replace job is queued."}
    },
)
async def create_replace(
    request: Request, response: Response, track_id: int, body: ReplaceIn
) -> ReplacePlanOut | JobSubmitted:
    """Preview a replacement, or queue it as a `replace` job against the plan's token."""
    check_source(body)
    library: LibraryActor = request.app.state.library
    track = await library.run(lambda lib: get_track(lib, track_id))
    if track is None:
        raise NotFound("track {} not found", track_id)
    path = await asyncio.to_thread(_media_path, track_id, track.path)
    return await replace_response(
        request,
        response,
        body,
        op="tracks.replace",
        token_body={**body.model_dump(by_alias=True), "id": track_id},
        item_id=track_id,
        path=str(path),
        current=path,
    )

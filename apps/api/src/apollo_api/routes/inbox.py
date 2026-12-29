"""The inbox API: the files staged for import (F8.1)."""

from __future__ import annotations

import asyncio
import hashlib
from typing import Annotated, Final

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
from rn_forge.sqlalchemy.jobs import JobWorker
from rn_forge.web import (
    DEFAULT_PAGE_SIZE_PARAM,
    DEFAULT_PAGE_TOKEN_PARAM,
    DomainConflict,
    NotFound,
    ValidationFailed,
    clamp_page_size,
    field_error,
)

from apollo_api.index.paging import decode_page_token, encode_page_token
from apollo_api.jobs.worker import JobType
from apollo_api.media.artwork import ArtworkSize
from apollo_api.media.ffmpeg import AudioError, probe_audio
from apollo_api.platform.errors import WriteFailedError
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import get_settings
from apollo_api.routes.artwork import artwork_response, artwork_source
from apollo_api.routes.audio import audio_response
from apollo_api.routes.jobs import JobSubmitted
from apollo_api.routes.replace import replace_response
from apollo_api.routes.status import require_capability
from apollo_api.validation.check import CheckState, RequiredTag
from apollo_api.workflows.artwork import apply_inbox_artwork
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.bulk_edit import Operation, validate_operations
from apollo_api.workflows.common_tags import CommonTagsOut, common_tags
from apollo_api.workflows.inbox import (
    InboxDetailOut,
    InboxFileOut,
    InboxFiles,
    InboxPage,
    count_checks,
    list_inbox,
)
from apollo_api.workflows.inbox_discard import (
    InboxDiscardIn,
    apply_discard,
    plan_inbox_discard,
)
from apollo_api.workflows.inbox_edit import (
    STAGED_FIELDS,
    InboxApplyOut,
    InboxBulkApplyOut,
    InboxBulkEditIn,
    InboxChange,
    InboxCleanIn,
    InboxEditIn,
    InboxFailureOut,
    InboxPlanOut,
    InboxScope,
    apply_change,
    plan_inbox_artwork,
    plan_inbox_bulk_edit,
    plan_inbox_clean,
    plan_inbox_edit,
    scope_files,
)
from apollo_api.workflows.plans import (
    PlanOut,
    TargetState,
    plan_token,
    require_plan_token,
)
from apollo_api.workflows.promote import (
    PromoteIn,
    PromotePlanOut,
    plan_promotion,
    states,
)
from apollo_api.workflows.replacement import (
    InboxReplaceIn,
    ReplacePlanOut,
    check_source,
)
from apollo_api.workflows.tracks import validate_changes
from apollo_api.workflows.trim import InboxTrimIn, bounds, trim_item

router = APIRouter(prefix="/v1/inbox", tags=["inbox"])

PREVIEW_LIMIT: Final = 200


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
    """List staged files, filtered by words, field terms and check, and sorted by one field."""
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


@router.delete("", operation_id="inboxDiscard")
async def discard_inbox_files(
    request: Request, body: InboxDiscardIn
) -> InboxPlanOut | InboxBulkApplyOut:
    """Dry-run the discard of staged files into a plan, or move them to trash."""
    inbox: InboxFiles = request.app.state.inbox
    plan = await asyncio.to_thread(plan_inbox_discard, inbox, body.paths)
    token = plan_token(
        "inbox.discard",
        body.model_dump(by_alias=True),
        [discard.state for discard in plan],
    )
    if body.dry_run:
        return InboxPlanOut(
            items=[discard.item for discard in plan[:PREVIEW_LIMIT]],
            refusals=[],
            affected=len(plan),
            truncated=len(plan) > PREVIEW_LIMIT,
            plan_token=token,
        )
    require_plan_token(token, body.plan_token)
    async with AuditBatch(request.app.state.sessions) as batch:
        failed = await apply_discard(batch, plan, settings=get_settings())
    return InboxBulkApplyOut(
        batch_id=batch.id, changed=len(plan) - len(failed), failed=failed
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


@router.put("/artwork", operation_id="inboxArtworkPut")
async def put_inbox_artwork(
    request: Request,
    path: str = Query(),
    file: Annotated[UploadFile | None, File()] = None,
    url: Annotated[str | None, Form()] = None,
    dry_run: Annotated[bool, Form(alias="dryRun")] = True,
    plan_token_: Annotated[str | None, Form(alias="planToken")] = None,
) -> InboxPlanOut | InboxApplyOut:
    """Dry-run replacing a staged file's picture, or apply it against the token."""
    data = await artwork_source(request, file, url)
    return await _change_artwork(
        request, path, data, url=url, dry_run=dry_run, token_given=plan_token_
    )


@router.delete("/artwork", operation_id="inboxArtworkDelete")
async def delete_inbox_artwork(
    request: Request,
    path: str = Query(),
    dry_run: Annotated[bool, Query(alias="dryRun")] = True,
    plan_token_: Annotated[str | None, Query(alias="planToken")] = None,
) -> InboxPlanOut | InboxApplyOut:
    """Dry-run removing a staged file's picture, or apply it against the token."""
    return await _change_artwork(
        request, path, None, url=None, dry_run=dry_run, token_given=plan_token_
    )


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
    return await _applied(request, batch.id, error, path)


async def _applied(
    request: Request, batch_id: str, error: str | None, path: str
) -> InboxApplyOut:
    """Raise the write's failure, else read the file again."""
    if error is not None:
        raise WriteFailedError("inbox file {} could not be written", path)
    inbox: InboxFiles = request.app.state.inbox
    file = await asyncio.to_thread(inbox.get, path)
    return InboxApplyOut(batch_id=batch_id, file=file)


async def _change_artwork(
    request: Request,
    path: str,
    data: bytes | None,
    *,
    url: str | None,
    dry_run: bool,
    token_given: str | None,
) -> InboxPlanOut | InboxApplyOut:
    """Dry-run or apply one staged file's picture change."""
    inbox: InboxFiles = request.app.state.inbox
    change = await asyncio.to_thread(plan_inbox_artwork, inbox, path, data, url)
    digest = None if data is None else hashlib.sha256(data).hexdigest()
    token = plan_token(
        "inbox.artwork",
        {"path": path, "digest": digest, "url": url},
        [change.state],
    )
    if dry_run:
        return _preview(change, 1 if change.item else 0, token)
    require_plan_token(token, token_given)
    async with AuditBatch(request.app.state.sessions) as batch:
        error = await apply_inbox_artwork(batch, change, data, settings=get_settings())
    return await _applied(request, batch.id, error, path)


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


@router.post("/common-tags", operation_id="inboxCommonTags")
async def get_inbox_common_tags(request: Request, body: InboxScope) -> CommonTagsOut:
    """Say which tag values the selected staged files share, mix or lack."""
    inbox: InboxFiles = request.app.state.inbox
    files = await asyncio.to_thread(scope_files, inbox, body.paths)
    tags = [f.model_dump(by_alias=False) for f in files if f.error is None]
    return common_tags(tags, STAGED_FIELDS)


def _validate_staged_operations(operations: list[Operation]) -> None:
    """Raise `ValidationFailed` for operations a staged file cannot take."""
    errors = validate_operations(operations)
    staged = {d.name for d in STAGED_FIELDS}
    errors += [
        field_error(("operations", index, "field"), "is not an editable field")
        for index, operation in enumerate(operations)
        # Only one the shared check accepts: the others already have an error.
        if operation.field not in staged and not validate_operations([operation])
    ]
    if errors:
        raise ValidationFailed("{} invalid field(s)", len(errors), errors=errors)


@router.post("/bulk-edit", operation_id="inboxBulkEdit")
async def bulk_edit_inbox_files(
    request: Request, body: InboxBulkEditIn
) -> InboxPlanOut | InboxBulkApplyOut:
    """Dry-run tag operations over staged files into a plan, or apply it."""
    _validate_staged_operations(body.operations)
    inbox: InboxFiles = request.app.state.inbox
    plan = await asyncio.to_thread(
        plan_inbox_bulk_edit, inbox, body.paths, body.operations
    )
    token = plan_token(
        "inbox.bulk-edit",
        body.model_dump(by_alias=True),
        [change.state for change in plan.changes],
    )
    if body.dry_run:
        items = [change.item for change in plan.changes if change.item]
        return InboxPlanOut(
            items=items[:PREVIEW_LIMIT],
            refusals=plan.refusals,
            affected=len(items),
            truncated=len(items) > PREVIEW_LIMIT,
            plan_token=token,
        )
    require_plan_token(token, body.plan_token)
    failed = [
        InboxFailureOut(path=r.target.removeprefix("inbox:"), reason=r.message)
        for r in plan.refusals
    ]
    changed = 0
    async with AuditBatch(request.app.state.sessions) as batch:
        for change in plan.changes:
            error = await apply_change(
                batch, AuditOp.TAG_WRITE, change, settings=get_settings()
            )
            if error is None:
                changed += 1
            else:
                assert change.item is not None
                failed.append(InboxFailureOut(path=change.item.path, reason=error))
    return InboxBulkApplyOut(batch_id=batch.id, changed=changed, failed=failed)


@router.post(
    "/promote",
    operation_id="inboxPromote",
    dependencies=[Depends(require_capability("library_mutation"))],
    responses={
        202: {"model": JobSubmitted, "description": "The promotion job is queued."}
    },
)
async def promote_inbox_files(
    request: Request, response: Response, body: PromoteIn
) -> PromotePlanOut | JobSubmitted:
    """Preview the promotion of staged files, or queue it as an `inbox_promote` job against the plan's token."""
    plan = await plan_promotion(
        request.app.state.library, request.app.state.inbox, body.paths
    )
    ready = [p for p in plan if p.item.state == "ready"]
    token = plan_token("inbox.promote", body.model_dump(by_alias=True), states(plan))
    if body.dry_run:
        return PromotePlanOut(
            items=[p.item for p in plan],
            ready=len(ready),
            blocked=len(plan) - len(ready),
            plan_token=token,
        )
    if body.add_to_music:
        require_capability("music_app")(request)
    require_plan_token(token, body.plan_token)
    if not ready:
        raise ValidationFailed("no file is ready to promote")
    worker: JobWorker = request.app.state.jobs
    job_id = await worker.enqueue(
        JobType.INBOX_PROMOTE,
        {
            "files": [
                {
                    "path": p.item.path,
                    "destination": str(p.destination),
                    "mtimeNs": p.mtime_ns,
                }
                for p in ready
            ],
            "addToMusic": body.add_to_music,
        },
    )
    response.status_code = 202
    return JobSubmitted(job_id=job_id)


@router.post(
    "/trim",
    operation_id="inboxTrim",
    dependencies=[Depends(require_capability("trim"))],
    responses={202: {"model": JobSubmitted, "description": "The trim job is queued."}},
)
async def trim_inbox_file(
    request: Request, response: Response, body: InboxTrimIn
) -> PlanOut | JobSubmitted:
    """Preview a staged file's trim, or queue it as a `trim` job against the plan's token."""
    inbox: InboxFiles = request.app.state.inbox
    file = await asyncio.to_thread(inbox.resolve, body.path)
    mtime_ns = file.stat().st_mtime_ns
    try:
        probe = await asyncio.to_thread(probe_audio, file, request.app.state.runner)
    except AudioError as exc:
        raise DomainConflict(
            "inbox file {} cannot be read: {}", body.path, str(exc)
        ) from exc
    start, end = bounds(body.start_seconds, body.end_seconds, probe.duration)
    item = trim_item(0, body.path, probe, start, end)
    token = plan_token(
        "inbox.trim",
        body.model_dump(by_alias=True),
        [TargetState(0, body.path, mtime_ns, None)],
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
            "id": None,
            "path": body.path,
            "start": start,
            "end": end,
            "mtimeNs": mtime_ns,
        },
    )
    response.status_code = 202
    return JobSubmitted(job_id=job_id)


@router.post(
    "/replace",
    operation_id="inboxReplace",
    dependencies=[Depends(require_capability("replace"))],
    responses={
        202: {"model": JobSubmitted, "description": "The replace job is queued."}
    },
)
async def replace_inbox_file(
    request: Request, response: Response, body: InboxReplaceIn
) -> ReplacePlanOut | JobSubmitted:
    """Preview a staged file's replacement, or queue it as a `replace` job."""
    check_source(body)
    inbox: InboxFiles = request.app.state.inbox
    file = await asyncio.to_thread(inbox.resolve, body.path)
    return await replace_response(
        request,
        response,
        body,
        op="inbox.replace",
        token_body=body.model_dump(by_alias=True),
        item_id=None,
        path=body.path,
        current=file,
    )

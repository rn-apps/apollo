"""The annotation API: facts apollo keeps that no file carries (ADR-0010)."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request
from pydantic import field_validator
from rn_forge.commons.fs.documents import JsonUtils
from rn_forge.web import DomainConflict, NotFound, ValidationFailed, WireModel
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.index.annotations import annotation_key
from apollo_api.platform.errors import WriteFailedError
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.annotation_rows import (
    GROUP_TYPES,
    KEY_COLUMNS,
    Kind,
    Row,
    display_name,
    label,
    load_row,
    ref,
)
from apollo_api.workflows.annotations import (
    OrphanOut,
    Strategy,
    change_row,
    orphans,
    plan_relink,
)
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.models import AlbumAnnotation, ArtistAnnotation
from apollo_api.workflows.plans import (
    PlanItemOut,
    PlanOut,
    TagValue,
    TargetState,
    plan_token,
    require_plan_token,
)

router = APIRouter(prefix="/v1/annotations", tags=["annotations"])

type ArtistTypeName = Literal["unknown", "solo", "duo", "band", "troupe", "orchestra"]

_ARTIST_DEFAULTS: Row = {
    "artist_type": "unknown",
    "sort_name": None,
    "born": None,
    "died": None,
    "country": None,
    "avatar_path": None,
    "notes": None,
    "no_split": False,
}
_ALBUM_DEFAULTS: Row = {
    "edition": None,
    "catalog_number": None,
    "purchased_at": None,
    "notes": None,
}


class ArtistAnnotationOut(WireModel):
    """One artist's annotation, or the defaults when there is none."""

    exists: bool
    key: str
    display_name: str
    artist_type: ArtistTypeName
    sort_name: str | None
    born: str | None
    died: str | None
    country: str | None
    avatar_path: str | None
    notes: str | None
    no_split: bool
    updated_at: datetime | None


class ArtistAnnotationIn(WireModel):
    """The whole annotation to store; a dry run unless `dry_run` is false."""

    artist_type: ArtistTypeName = "unknown"
    sort_name: str | None = None
    born: str | None = None
    died: str | None = None
    country: str | None = None
    avatar_path: str | None = None
    notes: str | None = None
    no_split: bool = False
    dry_run: bool = True
    plan_token: str | None = None

    @field_validator("sort_name", "born", "died", "country", "avatar_path", "notes")
    @classmethod
    def _blank_is_null(cls, value: str | None) -> str | None:
        return (value or "").strip() or None


class AlbumAnnotationOut(WireModel):
    """One album's annotation, or the defaults when there is none."""

    exists: bool
    album_key: str
    albumartist: str
    album: str
    edition: str | None
    catalog_number: str | None
    purchased_at: str | None
    notes: str | None
    updated_at: datetime | None


class AlbumAnnotationIn(WireModel):
    """The whole annotation to store; a dry run unless `dry_run` is false."""

    albumartist: str
    album: str
    edition: str | None = None
    catalog_number: str | None = None
    purchased_at: str | None = None
    notes: str | None = None
    dry_run: bool = True
    plan_token: str | None = None

    @field_validator("edition", "catalog_number", "purchased_at", "notes")
    @classmethod
    def _blank_is_null(cls, value: str | None) -> str | None:
        return (value or "").strip() or None


class AnnotationApplyOut(WireModel):
    """The audit batch an applied annotation change made."""

    batch_id: str


class OrphansOut(WireModel):
    """Every annotation that matches nothing in the library."""

    items: list[OrphanOut]


class RelinkIn(WireModel):
    """Which annotation to move where; a dry run unless `dry_run` is false."""

    kind: Kind
    from_key: str
    to_key: str
    strategy: Strategy | None = None
    dry_run: bool = True
    plan_token: str | None = None


def _item(kind: Kind, current: Row | None, after: Row | None) -> PlanItemOut:
    """List the editable fields that turning `current` into `after` changes."""
    defaults = _ARTIST_DEFAULTS if kind == "artist" else _ALBUM_DEFAULTS
    old: dict[str, TagValue] = {**defaults, **(current or {})}
    new: dict[str, TagValue] = {**defaults, **(after or {})}
    changed = [name for name in defaults if old[name] != new[name]]
    row = after if current is None else current
    assert row is not None
    return PlanItemOut(
        id=0,
        path=label(kind, row),
        before={name: old[name] for name in changed},
        after={name: new[name] for name in changed},
    )


def _plan(
    op: str,
    kind: Kind,
    key: str,
    body: dict[str, object],
    current: Row | None,
    after: Row | None,
) -> PlanOut:
    """Plan turning `current` into `after`, listing only the changed editable fields."""
    item = _item(kind, current, after)
    items = [item] if item.after or after is None else []
    state = TargetState(
        0, ref(kind, key), 0, JsonUtils.serialize(current, sort_keys=True)
    )
    return PlanOut(
        items=items,
        refusals=[],
        affected=len(items),
        truncated=False,
        plan_token=plan_token(op, {"kind": kind, "key": key, **body}, [state]),
    )


async def _apply(
    sessions: async_sessionmaker[AsyncSession],
    plan: PlanOut,
    kind: Kind,
    before: Row | None,
    after: Row | None,
) -> AnnotationApplyOut:
    error: str | None = None
    async with AuditBatch(sessions) as batch:
        if plan.items:
            error = await change_row(
                batch, sessions=sessions, kind=kind, before=before, after=after
            )
    if error is not None:
        raise WriteFailedError("the annotation could not be written")
    return AnnotationApplyOut(batch_id=batch.id)


@router.get("/orphans", operation_id="annotationsOrphans")
async def list_orphans(request: Request) -> OrphansOut:
    """List the annotations that match nothing, with the closest current names."""
    found = await orphans(
        request.app.state.sessions, request.app.state.library, get_settings()
    )
    return OrphansOut(items=found)


@router.post("/relink", operation_id="annotationsRelink")
async def relink_annotation(
    request: Request, body: RelinkIn
) -> PlanOut | AnnotationApplyOut:
    """Dry-run moving an annotation onto a current name, or apply the plan."""
    sessions: async_sessionmaker[AsyncSession] = request.app.state.sessions
    kind = body.kind
    relink = await plan_relink(
        sessions,
        request.app.state.library,
        get_settings(),
        kind=kind,
        from_key=annotation_key(body.from_key),
        to_key=annotation_key(body.to_key),
        strategy=body.strategy,
    )
    items: list[PlanItemOut] = []
    for before, after in relink.changes:
        item = _item(kind, before, after)
        column = KEY_COLUMNS[kind]
        if after is not None and after[column] != before[column]:
            item.before["name"] = display_name(kind, before)
            item.after["name"] = display_name(kind, after)
        items.append(item)
    source = relink.source
    state = TargetState(
        0,
        ref(kind, str(source[KEY_COLUMNS[kind]])),
        0,
        JsonUtils.serialize([source, relink.target], sort_keys=True),
    )
    plan = PlanOut(
        items=items,
        refusals=relink.refusals,
        affected=len(items),
        truncated=False,
        plan_token=plan_token("annotations.relink", body.model_dump(), [state]),
    )
    if body.dry_run:
        return plan
    require_plan_token(plan.plan_token, body.plan_token)
    if plan.refusals:
        raise DomainConflict("{}", plan.refusals[0].message)
    error: str | None = None
    async with AuditBatch(sessions) as batch:
        for before, after in relink.changes:
            error = await change_row(
                batch, sessions=sessions, kind=kind, before=before, after=after
            )
            if error is not None:
                break
    if error is not None:
        raise WriteFailedError("the annotation could not be written")
    return AnnotationApplyOut(batch_id=batch.id)


@router.get("/artists/{name:path}", operation_id="annotationsArtistGet")
async def get_artist_annotation(request: Request, name: str) -> ArtistAnnotationOut:
    """Return the artist's annotation; an unannotated name answers the defaults."""
    key = annotation_key(name)
    async with request.app.state.sessions() as session:
        found: ArtistAnnotation | None = await session.get(ArtistAnnotation, key)
    if found is None:
        return ArtistAnnotationOut.model_validate(
            {
                **_ARTIST_DEFAULTS,
                "exists": False,
                "key": key,
                "display_name": name,
                "updated_at": None,
            },
            by_name=True,
        )
    columns = {c.key: getattr(found, c.key) for c in found.__table__.columns}
    columns["artist_type"] = found.artist_type.value
    return ArtistAnnotationOut.model_validate({**columns, "exists": True}, by_name=True)


@router.post("/artists/{name:path}", operation_id="annotationsArtistSave")
async def save_artist_annotation(
    request: Request, name: str, body: ArtistAnnotationIn
) -> PlanOut | AnnotationApplyOut:
    """Dry-run storing the artist's annotation, or apply it against the plan's token."""
    key = annotation_key(name)
    if not key:
        raise ValidationFailed("an artist name is required")
    sessions: async_sessionmaker[AsyncSession] = request.app.state.sessions
    current = await load_row(sessions, "artist", key)
    fields = body.model_dump(exclude={"dry_run", "plan_token"}, by_alias=False)
    after: Row = {
        "key": key,
        "display_name": name.strip() if current is None else current["display_name"],
        **fields,
        "no_split": body.no_split or body.artist_type in GROUP_TYPES,
    }
    plan = _plan("annotations.save", "artist", key, fields, current, after)
    if body.dry_run:
        return plan
    require_plan_token(plan.plan_token, body.plan_token)
    return await _apply(sessions, plan, "artist", current, after)


@router.get("/albums/{key:path}", operation_id="annotationsAlbumGet")
async def get_album_annotation(request: Request, key: str) -> AlbumAnnotationOut:
    """Return the album's annotation; an unannotated key answers the defaults."""
    key = annotation_key(key)
    async with request.app.state.sessions() as session:
        found: AlbumAnnotation | None = await session.get(AlbumAnnotation, key)
    if found is None:
        return AlbumAnnotationOut.model_validate(
            {
                **_ALBUM_DEFAULTS,
                "exists": False,
                "album_key": key,
                "albumartist": "",
                "album": "",
                "updated_at": None,
            },
            by_name=True,
        )
    columns = {c.key: getattr(found, c.key) for c in found.__table__.columns}
    return AlbumAnnotationOut.model_validate({**columns, "exists": True}, by_name=True)


@router.post("/albums/{key:path}", operation_id="annotationsAlbumSave")
async def save_album_annotation(
    request: Request, key: str, body: AlbumAnnotationIn
) -> PlanOut | AnnotationApplyOut:
    """Dry-run storing the album's annotation, or apply it against the plan's token."""
    key = annotation_key(key)
    if not key:
        raise ValidationFailed("an album key is required")
    sessions: async_sessionmaker[AsyncSession] = request.app.state.sessions
    current = await load_row(sessions, "album", key)
    fields = body.model_dump(exclude={"dry_run", "plan_token"}, by_alias=False)
    after: Row = {"album_key": key, **fields}
    plan = _plan("annotations.save", "album", key, fields, current, after)
    if body.dry_run:
        return plan
    require_plan_token(plan.plan_token, body.plan_token)
    return await _apply(sessions, plan, "album", current, after)


@router.delete("/{kind}/{key:path}", operation_id="annotationsDelete")
async def delete_annotation(
    request: Request,
    kind: Kind,
    key: str,
    dry_run: Annotated[bool, Query(alias="dryRun")] = True,
    plan_token_: Annotated[str | None, Query(alias="planToken")] = None,
) -> PlanOut | AnnotationApplyOut:
    """Dry-run removing an annotation, or apply it against the plan's token."""
    sessions: async_sessionmaker[AsyncSession] = request.app.state.sessions
    current = await load_row(sessions, kind, key)
    if current is None:
        raise NotFound("{} annotation {} not found", kind, key)
    plan = _plan("annotations.delete", kind, key, {}, current, None)
    if dry_run:
        return plan
    require_plan_token(plan.plan_token, plan_token_)
    return await _apply(sessions, plan, kind, current, None)

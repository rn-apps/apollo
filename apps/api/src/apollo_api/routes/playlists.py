"""The playlist API: hand-picked, ordered lists of tracks (ADR-0009, ADR-0020)."""

from __future__ import annotations

import asyncio
import hashlib
from collections.abc import Sequence
from datetime import datetime
from pathlib import Path
from typing import Annotated, Final, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import Field
from rn_forge.commons.fs.documents import JsonUtils
from rn_forge.fastapi import page_params
from rn_forge.sqlalchemy.pagination import keyset, next_page_token
from rn_forge.web import (
    Cursor,
    NotFound,
    OrderField,
    Page,
    ValidationFailed,
    WireModel,
    field_error,
)
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.index.actor import LibraryActor
from apollo_api.index.dto import TrackOut
from apollo_api.index.paging import (
    BeetsPageRequest,
    beets_page_params,
    encode_page_token,
)
from apollo_api.index.reads import existing_ids, page_members, query_items
from apollo_api.platform.db import Session
from apollo_api.platform.errors import WriteFailedError
from apollo_api.platform.models import new_id
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.models import Playlist, PlaylistTrack
from apollo_api.workflows.plans import (
    PlanItemOut,
    PlanOut,
    RefusalOut,
    TargetState,
    plan_token,
    require_plan_token,
)
from apollo_api.workflows.playlist_export import export_path, render, write_export
from apollo_api.workflows.playlist_rows import (
    Row,
    check_name,
    diff_rows,
    load_row,
    ref,
)
from apollo_api.workflows.playlists import change_playlist, titles

router = APIRouter(prefix="/v1/playlists", tags=["playlists"])

PAGE = page_params(cap=500, default=100)
TRACK_PAGE = beets_page_params()

NAME_LIMIT: Final = 200
IDS_LIMIT: Final = 50000

NEEDS_QUERY: Final = "Smart playlists require a query"
NO_TRACK_IDS: Final = "Smart playlists cannot store track ids"
NO_QUERY: Final = "Static playlists cannot store a query"


class PlaylistOut(WireModel):
    """One playlist as a list shows it."""

    id: str
    name: str
    kind: Literal["static", "smart"]
    query: str | None
    description: str | None
    track_count: int
    from_apple: bool
    apple_imported_at: datetime | None
    export_path: str | None
    created_at: datetime
    updated_at: datetime


class PlaylistDetailOut(PlaylistOut):
    """A playlist with its track ids in order."""

    ids: list[int]


class PlaylistTrackOut(TrackOut):
    """A track at its 1-based place in a playlist."""

    position: int


class PlaylistCreateIn(WireModel):
    """A new playlist; a dry run unless `dry_run` is false."""

    name: str
    kind: Literal["static", "smart"] = "static"
    query: str | None = None
    ids: list[int] = Field(default_factory=list[int], max_length=IDS_LIMIT)
    dry_run: bool = True
    plan_token: str | None = None


class PlaylistPatchIn(WireModel):
    """A new name, membership or query; a dry run unless `dry_run` is false."""

    name: str | None = None
    query: str | None = None
    ids: list[int] | None = Field(default=None, max_length=IDS_LIMIT)
    dry_run: bool = True
    plan_token: str | None = None


class PlaylistTracksIn(WireModel):
    """Tracks to add or remove; a dry run unless `dry_run` is false."""

    ids: list[int] = Field(min_length=1)
    dry_run: bool = True
    plan_token: str | None = None


class PlaylistApplyOut(WireModel):
    """The audit batch an applied playlist change made."""

    batch_id: str
    playlist_id: str


class ExportIn(WireModel):
    """An M3U8 export; a dry run unless `dry_run` is false."""

    dry_run: bool = True
    plan_token: str | None = None


class ExportOut(WireModel):
    """The file an applied export wrote, and its audit batch."""

    path: str
    tracks: int
    batch_id: str


def _name(value: str) -> str:
    """Return the stripped name, refusing a blank or over-long one."""
    name = value.strip()
    if not name or len(name) > NAME_LIMIT:
        raise ValidationFailed(
            "{} invalid field(s)",
            1,
            errors=[field_error(("name",), f"must be 1 to {NAME_LIMIT} characters")],
        )
    return name


async def _query(request: Request, value: str | None) -> str:
    """Return the stripped query of a smart playlist, refusing a blank or bad one."""
    query = (value or "").strip()
    if not query:
        raise ValidationFailed(NEEDS_QUERY)
    library: LibraryActor = request.app.state.library
    await library.run(lambda lib: query_items(lib, query))
    return query


async def _require_row(sessions: async_sessionmaker[AsyncSession], pid: str) -> Row:
    row = await load_row(sessions, pid)
    if row is None:
        raise NotFound("playlist {} not found", pid)
    return row


async def _require_static(sessions: async_sessionmaker[AsyncSession], pid: str) -> Row:
    row = await _require_row(sessions, pid)
    if row["kind"] == "smart":
        raise ValidationFailed(NO_TRACK_IDS)
    return row


async def _known(
    request: Request, ids: Sequence[int]
) -> tuple[list[int], list[RefusalOut]]:
    """Split ids, without repeats, into the library's tracks and refusals."""
    library: LibraryActor = request.app.state.library
    unique = list(dict.fromkeys(ids))
    present = await library.run(lambda lib: existing_ids(lib, unique))
    refusals = [
        RefusalOut(
            id=i, code="unknown-track", message=f"track {i} is not in the library"
        )
        for i in unique
        if i not in present
    ]
    return [i for i in unique if i in present], refusals


async def _change(
    request: Request,
    op: str,
    pid: str | None,
    body: dict[str, object],
    current: Row | None,
    after: Row | None,
    *,
    refusals: list[RefusalOut] | None = None,
    dry_run: bool,
    token_given: str | None,
) -> PlanOut | PlaylistApplyOut:
    """Plan turning `current` into `after`, or apply it against the plan's token.

    `pid` is `None` for a create; `after` holds only the changed keys of an update.
    """
    library: LibraryActor = request.app.state.library
    sessions: async_sessionmaker[AsyncSession] = request.app.state.sessions
    before = current
    if current is not None and after is not None:
        after = {k: v for k, v in after.items() if current[k] != v}
        before = {k: current[k] for k in after}
    if after is not None and "name" in after:
        await check_name(sessions, pid or "", after["name"])
    changes = before != after
    items: list[PlanItemOut] = []
    if changes:
        ids = [*(before or {}).get("ids", []), *(after or {}).get("ids", [])]
        names = await library.run(lambda lib: titles(lib, ids))
        old, new = diff_rows(names, before, after)
        named = current or after
        assert named is not None
        items = [
            PlanItemOut(id=0, path=f"Playlist: {named['name']}", before=old, after=new)
        ]
    state = TargetState(
        0, ref(pid or ""), 0, JsonUtils.serialize(current, sort_keys=True)
    )
    token = plan_token(f"playlists.{op}", {"playlistId": pid or "", **body}, [state])
    if dry_run:
        return PlanOut(
            items=items,
            refusals=refusals or [],
            affected=len(items),
            truncated=False,
            plan_token=token,
        )
    require_plan_token(token, token_given)
    target = pid or new_id()
    error: str | None = None
    async with AuditBatch(sessions) as batch:
        if changes:
            error = await change_playlist(batch, sessions, target, before, after)
    if error is not None:
        raise WriteFailedError("the playlist could not be written")
    return PlaylistApplyOut(batch_id=batch.id, playlist_id=target)


def _out(playlist: Playlist, ids: list[int]) -> PlaylistDetailOut:
    """Build the wire form from the row and the track ids the library still has."""
    return PlaylistDetailOut(
        id=playlist.id,
        name=playlist.name,
        kind=playlist.kind.value,
        query=playlist.query,
        description=playlist.description,
        track_count=len(ids),
        from_apple=playlist.apple_persistent_id is not None,
        apple_imported_at=playlist.apple_imported_at,
        export_path=playlist.export_path,
        created_at=playlist.created_at,
        updated_at=playlist.updated_at,
        ids=ids,
    )


async def _members(
    request: Request, db: AsyncSession, playlists: Sequence[Playlist]
) -> dict[str, list[int]]:
    """Map each playlist to the track ids the library has for it, in order."""
    rows = (
        await db.execute(
            select(PlaylistTrack.playlist_id, PlaylistTrack.item_id)
            .where(PlaylistTrack.playlist_id.in_([p.id for p in playlists]))
            .order_by(PlaylistTrack.position, PlaylistTrack.id)
        )
    ).all()
    library: LibraryActor = request.app.state.library
    present = await library.run(lambda lib: existing_ids(lib, [r[1] for r in rows]))
    members: dict[str, list[int]] = {p.id: [] for p in playlists}
    for pid, item_id in rows:
        if item_id in present:
            members[pid].append(item_id)
    queries = {p.id: p.query for p in playlists if p.query is not None}
    members.update(
        await library.run(
            lambda lib: {
                pid: [i.id for i in query_items(lib, query) if i.id is not None]
                for pid, query in queries.items()
            }
        )
    )
    return members


async def _detail(
    request: Request, db: AsyncSession, playlist_id: str
) -> PlaylistDetailOut:
    playlist = await db.get(Playlist, playlist_id)
    if playlist is None:
        raise NotFound("playlist {} not found", playlist_id)
    members = await _members(request, db, [playlist])
    return _out(playlist, members[playlist_id])


@router.get("", operation_id="playlistsList")
async def list_playlists(
    request: Request,
    page: Annotated[tuple[int, Cursor | None], Depends(PAGE)],
    db: Session,
) -> Page[PlaylistOut]:
    """List playlists by name."""
    size, cursor = page
    terms = (OrderField("name"),)
    stmt = keyset(
        select(Playlist),
        columns={"name": Playlist.name.expression},
        terms=terms,
        cursor=cursor,
        id_column=Playlist.id.expression,
    ).limit(size + 1)
    rows = list((await db.execute(stmt)).scalars())
    kept = rows[:size]
    token = (
        next_page_token([kept[-1].name], kept[-1].id, terms)
        if len(rows) > size
        else None
    )
    members = await _members(request, db, kept)
    return Page(
        items=[
            PlaylistOut.model_validate(
                _out(p, members[p.id]).model_dump(exclude={"ids"}), by_name=True
            )
            for p in kept
        ],
        next_page_token=token,
    )


@router.get("/{playlist_id}", operation_id="playlistsGet")
async def get_playlist(
    request: Request, playlist_id: str, db: Session
) -> PlaylistDetailOut:
    """Return one playlist with its track ids."""
    return await _detail(request, db, playlist_id)


@router.get("/{playlist_id}/tracks", operation_id="playlistsTracksList")
async def list_playlist_tracks(
    request: Request,
    playlist_id: str,
    page: Annotated[BeetsPageRequest, Depends(TRACK_PAGE)],
    db: Session,
) -> Page[PlaylistTrackOut]:
    """List a playlist's tracks in order, or as `sort` says, narrowed by `q`."""
    ids = (await _detail(request, db, playlist_id)).ids
    library: LibraryActor = request.app.state.library
    tracks, total = await library.run(lambda lib: page_members(lib, ids, page))
    positions = {item_id: n for n, item_id in enumerate(ids, start=1)}
    end = page.offset + len(tracks)
    return Page(
        items=[
            PlaylistTrackOut.model_validate(
                {**track.model_dump(), "position": positions[track.id]}, by_name=True
            )
            for track in tracks
        ],
        next_page_token=encode_page_token(end, page.query, page.sort)
        if end < total
        else None,
        total_size=total,
    )


@router.post("", operation_id="playlistsCreate")
async def create_playlist(
    request: Request, body: PlaylistCreateIn
) -> PlanOut | PlaylistApplyOut:
    """Dry-run creating a playlist, or apply it against the plan's token."""
    name = _name(body.name)
    query: str | None = None
    if body.kind == "smart":
        if body.ids:
            raise ValidationFailed(NO_TRACK_IDS)
        query = await _query(request, body.query)
    elif body.query is not None:
        raise ValidationFailed(NO_QUERY)
    ids, refusals = await _known(request, body.ids)
    after: Row = {
        "name": name,
        "kind": body.kind,
        "query": query,
        "description": None,
        "apple_persistent_id": None,
        "ids": ids,
    }
    return await _change(
        request,
        "create",
        None,
        body.model_dump(by_alias=True),
        None,
        after,
        refusals=refusals,
        dry_run=body.dry_run,
        token_given=body.plan_token,
    )


@router.patch("/{playlist_id}", operation_id="playlistsPatch")
async def patch_playlist(
    request: Request, playlist_id: str, body: PlaylistPatchIn
) -> PlanOut | PlaylistApplyOut:
    """Dry-run renaming, reordering or requerying a playlist, or apply the plan's token."""
    current = await _require_row(request.app.state.sessions, playlist_id)
    after: Row = {}
    refusals: list[RefusalOut] = []
    if body.name is not None:
        after["name"] = _name(body.name)
    smart = current["kind"] == "smart"
    if smart and body.ids is not None:
        raise ValidationFailed(NO_TRACK_IDS)
    if body.query is not None:
        if not smart:
            raise ValidationFailed(NO_QUERY)
        after["query"] = await _query(request, body.query)
    if body.ids is not None:
        after["ids"], refusals = await _known(request, body.ids)
    return await _change(
        request,
        "patch",
        playlist_id,
        body.model_dump(by_alias=True),
        current,
        after,
        refusals=refusals,
        dry_run=body.dry_run,
        token_given=body.plan_token,
    )


@router.post("/{playlist_id}/tracks", operation_id="playlistsAddTracks")
async def add_playlist_tracks(
    request: Request, playlist_id: str, body: PlaylistTracksIn
) -> PlanOut | PlaylistApplyOut:
    """Dry-run appending the tracks not already there, or apply it against the plan's token."""
    current = await _require_static(request.app.state.sessions, playlist_id)
    ids, refusals = await _known(request, body.ids)
    stored: list[int] = current["ids"]
    present = set(stored)
    return await _change(
        request,
        "add",
        playlist_id,
        body.model_dump(by_alias=True),
        current,
        {"ids": [*stored, *(i for i in ids if i not in present)]},
        refusals=refusals,
        dry_run=body.dry_run,
        token_given=body.plan_token,
    )


@router.post("/{playlist_id}/tracks/remove", operation_id="playlistsRemoveTracks")
async def remove_playlist_tracks(
    request: Request, playlist_id: str, body: PlaylistTracksIn
) -> PlanOut | PlaylistApplyOut:
    """Dry-run taking tracks out, or apply it against the plan's token."""
    current = await _require_static(request.app.state.sessions, playlist_id)
    gone = set(body.ids)
    return await _change(
        request,
        "remove",
        playlist_id,
        body.model_dump(by_alias=True),
        current,
        {"ids": [i for i in current["ids"] if i not in gone]},
        dry_run=body.dry_run,
        token_given=body.plan_token,
    )


@router.delete("/{playlist_id}", operation_id="playlistsDelete")
async def delete_playlist(
    request: Request,
    playlist_id: str,
    dry_run: Annotated[bool, Query(alias="dryRun")] = True,
    plan_token_: Annotated[str | None, Query(alias="planToken")] = None,
) -> PlanOut | PlaylistApplyOut:
    """Dry-run deleting a playlist, or apply it against the plan's token."""
    current = await _require_row(request.app.state.sessions, playlist_id)
    return await _change(
        request,
        "delete",
        playlist_id,
        {},
        current,
        None,
        dry_run=dry_run,
        token_given=plan_token_,
    )


def _mtime(path: Path) -> int:
    return path.stat().st_mtime_ns if path.exists() else -1


@router.post("/{playlist_id}/export", operation_id="playlistsExport")
async def export_playlist(
    request: Request, playlist_id: str, body: ExportIn, db: Session
) -> PlanOut | ExportOut:
    """Dry-run writing the playlist as M3U8, or apply it against the plan's token."""
    playlist = await _detail(request, db, playlist_id)
    library: LibraryActor = request.app.state.library
    count, text = await library.run(
        lambda lib: (
            len(items := [i for n in playlist.ids if (i := lib.get_item(n))]),
            render(items),
        )
    )
    path = export_path(get_settings(), playlist.name)
    mtime = await asyncio.to_thread(_mtime, path)
    state = TargetState(0, str(path), mtime, hashlib.sha256(text.encode()).hexdigest())
    token = plan_token("playlists.export", {"playlistId": playlist_id}, [state])
    if body.dry_run:
        item = PlanItemOut(
            id=0,
            path=f"Playlist: {playlist.name}",
            before={"file": None if mtime == -1 else str(path)},
            after={"file": str(path), "tracks": count},
        )
        return PlanOut(
            items=[item],
            refusals=[],
            affected=1,
            truncated=False,
            plan_token=token,
        )
    require_plan_token(token, body.plan_token)
    sessions: async_sessionmaker[AsyncSession] = request.app.state.sessions
    async with AuditBatch(sessions) as batch:
        error = await write_export(
            batch, sessions=sessions, path=path, text=text, playlist_id=playlist_id
        )
    if error is not None:
        raise WriteFailedError("the playlist could not be exported")
    return ExportOut(path=str(path), tracks=count, batch_id=batch.id)

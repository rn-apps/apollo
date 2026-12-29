"""The Apple Music API: statistics and playlists read one way from Music.app (ADR-0017)."""

from __future__ import annotations

import asyncio
import os
from collections.abc import Sequence
from datetime import datetime
from pathlib import Path
from typing import Annotated, Final, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from rn_forge.commons.fs.documents import JsonUtils
from rn_forge.fastapi import page_params
from rn_forge.sqlalchemy.pagination import keyset, next_page_token
from rn_forge.web import (
    Cursor,
    DomainConflict,
    NotFound,
    OrderField,
    Page,
    ValidationFailed,
    WireModel,
)
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.apple.library_xml import path_key, read_stats
from apollo_api.apple.models import AppleStat
from apollo_api.apple.music import MusicApp, MusicTarget
from apollo_api.index.actor import LibraryActor
from apollo_api.jobs.worker import JobType
from apollo_api.platform.db import Session
from apollo_api.platform.errors import MusicAppError, PlanStaleError
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import get_settings
from apollo_api.routes.jobs import JobSubmitted, Worker
from apollo_api.routes.playlists import get_playlist
from apollo_api.workflows.apple_playlists import (
    import_token,
    plan_import,
    plan_items,
)
from apollo_api.workflows.apple_stats import library_paths
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.models import Playlist
from apollo_api.workflows.plans import (
    PlanItemOut,
    PlanOut,
    TagValue,
    TargetState,
    plan_token,
    require_plan_token,
)

router = APIRouter(prefix="/v1/apple", tags=["apple"])

PAGE = page_params(cap=500, default=100)

#: The most paths the reconciliation lists on each side.
RECONCILE_CAP: Final = 200

#: The most titles a push preview lists as absent from the last export.
UNEXPORTED_CAP: Final = 50

_SORT_COLUMNS: Final = {
    "playCount": AppleStat.play_count,
    "rating": AppleStat.rating,
    "skipCount": AppleStat.skip_count,
    "lastPlayed": AppleStat.last_played,
}


class AppleStatusOut(WireModel):
    """The export, the last import and Music.app."""

    music_running: bool
    icloud_sync_library: bool | None
    relocation_verified: bool
    relocation_mode: Literal["set-location", "export-reimport"]
    xml_path: str | None
    xml_available: bool
    stats_imported_at: datetime | None
    stats_track_count: int
    stats_source_path: str | None


class ImportStats(WireModel):
    """A request to import statistics, optionally from a given export."""

    xml_path: str | None = None


class ImportPlaylists(WireModel):
    """A request to import playlists; a dry run unless `dry_run` is false."""

    xml_path: str | None = None
    dry_run: bool = True
    plan_token: str | None = None


class PushPlaylist(WireModel):
    """A playlist to send to Music.app; a dry run unless `dry_run` is false."""

    playlist_id: str
    dry_run: bool = True
    plan_token: str | None = None


class PushOut(WireModel):
    """What an applied push left in Music.app, and its audit batch."""

    playlist: str
    sent: int
    added: int
    unmatched: int
    batch_id: str


class AppleStatOut(WireModel):
    """One file's statistics."""

    path: str
    title: str
    play_count: int
    rating: int | None
    loved: bool
    skip_count: int
    last_played: str | None


class ReconcileOut(WireModel):
    """The files only one of apollo and the export knows."""

    source_path: str
    matched: int
    missing_from_music_count: int
    missing_from_apollo_count: int
    missing_from_music: list[str]
    missing_from_apollo: list[str]


def _export_path() -> Path | None:
    """The configured export, else the one apollo asked for earlier, if any."""
    settings = get_settings()
    if settings.music_xml_path is not None:
        return settings.music_xml_path.expanduser()
    exported = settings.reports_path.resolve() / "apple-library.xml"
    return exported if exported.is_file() else None


@router.get("/status", operation_id="appleStatusGet")
async def get_status(request: Request, db: Session) -> AppleStatusOut:
    """Return the state of the export, the import and Music.app."""
    music = MusicApp(request.app.state.runner)
    xml = _export_path()
    verified = get_settings().apple_relocation_verified
    count = await db.scalar(select(func.count()).select_from(AppleStat))
    last = await db.scalar(select(AppleStat).limit(1))
    return AppleStatusOut(
        music_running=await asyncio.to_thread(music.running),
        icloud_sync_library=request.app.state.tools.checks.icloud_sync_library,
        relocation_verified=verified,
        relocation_mode="set-location" if verified else "export-reimport",
        xml_path=None if xml is None else str(xml),
        xml_available=xml is not None and xml.is_file(),
        stats_imported_at=None if last is None else last.imported_at,
        stats_track_count=count or 0,
        stats_source_path=None if last is None else last.source_path,
    )


@router.post("/import-stats", status_code=202, operation_id="appleImportStats")
async def import_stats(body: ImportStats, worker: Worker) -> JobSubmitted:
    """Queue an import of the given, the configured or a new export."""
    path = body.xml_path or get_settings().music_xml_path
    if path is not None and not Path(path).expanduser().is_file():
        raise NotFound("Music XML export {} was not found", path)
    payload = {"xmlPath": body.xml_path} if body.xml_path else {}
    return JobSubmitted(job_id=await worker.enqueue(JobType.APPLE_STATS, payload))


async def _import_source(request: Request, body: ImportPlaylists) -> Path:
    """The named export, else apollo's own, which only the dry run writes."""
    settings = get_settings()
    named = body.xml_path or settings.music_xml_path
    if named is not None:
        xml = Path(named).expanduser()
        if not xml.is_file():
            raise NotFound("Music XML export {} was not found", xml)
        return xml
    xml = settings.reports_path.resolve() / "apple-library.xml"
    if body.dry_run:
        await asyncio.to_thread(MusicApp(request.app.state.runner).export_library, xml)
    elif not xml.is_file():
        raise PlanStaleError("the export is gone; preview the import again")
    return xml


@router.post(
    "/import-playlists",
    operation_id="appleImportPlaylists",
    responses={202: {"model": JobSubmitted, "description": "The import is queued."}},
)
async def import_playlists(
    request: Request, response: Response, body: ImportPlaylists, worker: Worker
) -> PlanOut | JobSubmitted:
    """Preview the import of Music.app's playlists, or queue it as an `apple_sync` job."""
    xml = await _import_source(request, body)
    if not body.dry_run:
        job_id = await worker.enqueue(
            JobType.APPLE_SYNC, {"source": str(xml), "planToken": body.plan_token}
        )
        response.status_code = 202
        return JobSubmitted(job_id=job_id)
    library: LibraryActor = request.app.state.library
    plan = await plan_import(request.app.state.sessions, library, xml)
    items = await plan_items(library, plan.changes)
    return PlanOut(
        items=items,
        refusals=plan.refusals,
        affected=len(items),
        truncated=False,
        plan_token=import_token(xml, plan.states),
    )


def _push_item(
    name: str,
    tracks: Sequence[tuple[str, str]],
    target: MusicTarget,
    exported: set[str],
) -> PlanItemOut:
    """Describe the push of `tracks`, as (title, path), over what Music.app holds."""
    before = "not there"
    after: dict[str, TagValue] = {}
    if target.linked is None:
        after["Music.app"] = f"new playlist with {len(tracks)} tracks"
        if target.same_name > 0:
            after["note"] = "a playlist of this name exists and is left alone"
    else:
        before = f"{target.linked[0]} tracks"
        after["Music.app"] = f"refill with {len(tracks)} tracks"
    if exported:
        # Music.app may add these files to its library.
        missing = [t for t, path in tracks if path_key(path) not in exported]
        if missing:
            after["not in Music.app's last export"] = missing[:UNEXPORTED_CAP]
    return PlanItemOut(
        id=0, path=f"Playlist: {name}", before={"Music.app": before}, after=after
    )


async def _link(
    sessions: async_sessionmaker[AsyncSession], playlist_id: str, persistent_id: str
) -> None:
    """Give the Music.app id to this playlist and take it from any other."""
    async with sessions() as session:
        await session.execute(
            update(Playlist)
            .where(Playlist.apple_persistent_id == persistent_id)
            .values(apple_persistent_id=None)
        )
        await session.execute(
            update(Playlist)
            .where(Playlist.id == playlist_id)
            .values(apple_persistent_id=persistent_id)
        )
        await session.commit()


@router.post("/push-playlist", operation_id="applePushPlaylist")
async def push_playlist(
    request: Request, body: PushPlaylist, db: Session
) -> PlanOut | PushOut:
    """Dry-run sending a playlist to Music.app, or apply it against the plan's token.

    Music.app's side of it cannot be undone (ADR-0017).
    """
    playlist = await get_playlist(request, body.playlist_id, db)
    if not playlist.ids:
        raise ValidationFailed("the playlist has no tracks")
    library: LibraryActor = request.app.state.library
    tracks = await library.run(
        lambda lib: [
            (item.title, os.fsdecode(item.filepath))
            for item_id in playlist.ids
            if (item := lib.get_item(item_id))
        ]
    )
    paths = [path for _, path in tracks]
    row = await db.get(Playlist, playlist.id)
    persistent_id = (row.apple_persistent_id if row else None) or ""
    music = MusicApp(request.app.state.runner)
    target = await asyncio.to_thread(music.playlist, persistent_id, playlist.name)
    if target.linked is not None and target.linked[1]:
        raise DomainConflict("“{}” is a smart playlist in Music.app", playlist.name)
    state = TargetState(
        0,
        f"apple:{playlist.id}",
        0,
        JsonUtils.serialize(
            [persistent_id, target.linked, target.same_name, paths], sort_keys=True
        ),
    )
    token = plan_token("apple.push", {"playlistId": playlist.id}, [state])
    if body.dry_run:
        exported = set((await db.execute(select(AppleStat.path))).scalars())
        item = _push_item(playlist.name, tracks, target, exported)
        return PlanOut(
            items=[item], refusals=[], affected=1, truncated=False, plan_token=token
        )
    require_plan_token(token, body.plan_token)
    sessions: async_sessionmaker[AsyncSession] = request.app.state.sessions
    added = 0
    async with (
        AuditBatch(sessions) as batch,
        batch.step(
            AuditOp.EXPORT, path_after=f"Music.app playlist: {playlist.name}"
        ) as step,
    ):
        new_id, added = await asyncio.to_thread(
            music.replace_playlist,
            persistent_id if target.linked is not None else "",
            playlist.name,
            paths,
        )
        step.updates["tags_after"] = {"sent": len(paths), "landed": added}
        await _link(sessions, playlist.id, new_id)
    if step.error is not None:
        raise MusicAppError("{}", step.error)
    return PushOut(
        playlist=playlist.name,
        sent=len(paths),
        added=added,
        unmatched=max(len(paths) - added, 0),
        batch_id=batch.id,
    )


@router.get("/stats", operation_id="appleStatsList")
async def list_stats(
    page: Annotated[tuple[int, Cursor | None], Depends(PAGE)],
    db: Session,
    view: Literal["played", "loved"] = "played",
    sort: Literal["playCount", "rating", "skipCount", "lastPlayed"] = "playCount",
    descending: Annotated[bool, Query()] = True,
) -> Page[AppleStatOut]:
    """List the played or the loved files, sorted by one play column."""
    size, cursor = page
    terms = (OrderField(sort, descending=descending),)
    shown = AppleStat.play_count > 0 if view == "played" else AppleStat.loved
    stmt = keyset(
        select(AppleStat).where(shown),
        columns={name: column.expression for name, column in _SORT_COLUMNS.items()},
        terms=terms,
        cursor=cursor,
        id_column=AppleStat.path.expression,
    ).limit(size + 1)
    rows = list((await db.execute(stmt)).scalars())
    kept = rows[:size]
    token = (
        next_page_token(
            [getattr(kept[-1], _SORT_COLUMNS[sort].key)], kept[-1].path, terms
        )
        if len(rows) > size
        else None
    )
    return Page(
        items=[
            AppleStatOut(
                path=row.path,
                title=Path(row.path).stem,
                play_count=row.play_count,
                rating=row.rating,
                loved=row.loved,
                skip_count=row.skip_count,
                last_played=row.last_played,
            )
            for row in kept
        ],
        next_page_token=token,
    )


@router.get("/reconcile", operation_id="appleReconcileGet")
async def reconcile(request: Request) -> ReconcileOut:
    """Compare the export's files with apollo's."""
    xml = _export_path()
    if xml is None or not xml.is_file():
        raise NotFound("No Music XML export is configured")
    stats = await asyncio.to_thread(read_stats, xml)
    theirs = {stat.path for stat in stats}
    ours = await library_paths(request.app.state.library)
    missing_from_music = sorted(ours - theirs)
    missing_from_apollo = sorted(theirs - ours)
    return ReconcileOut(
        source_path=str(xml),
        matched=len(ours & theirs),
        missing_from_music_count=len(missing_from_music),
        missing_from_apollo_count=len(missing_from_apollo),
        missing_from_music=missing_from_music[:RECONCILE_CAP],
        missing_from_apollo=missing_from_apollo[:RECONCILE_CAP],
    )

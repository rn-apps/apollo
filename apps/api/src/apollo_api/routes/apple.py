"""The Apple Music API: statistics and playlists read one way from Music.app (ADR-0017)."""

from __future__ import annotations

import asyncio
from datetime import datetime
from pathlib import Path
from typing import Annotated, Final, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from rn_forge.fastapi import page_params
from rn_forge.sqlalchemy.pagination import keyset, next_page_token
from rn_forge.web import Cursor, NotFound, OrderField, Page, WireModel
from sqlalchemy import func, select

from apollo_api.apple.library_xml import read_stats
from apollo_api.apple.models import AppleStat
from apollo_api.apple.music import MusicApp
from apollo_api.index.actor import LibraryActor
from apollo_api.jobs.worker import JobType
from apollo_api.platform.db import Session
from apollo_api.platform.errors import PlanStaleError
from apollo_api.platform.settings import get_settings
from apollo_api.routes.jobs import JobSubmitted, Worker
from apollo_api.workflows.apple_playlists import (
    import_token,
    plan_import,
    plan_items,
)
from apollo_api.workflows.apple_stats import library_paths
from apollo_api.workflows.plans import PlanOut

router = APIRouter(prefix="/v1/apple", tags=["apple"])

PAGE = page_params(cap=500, default=100)

#: The most paths the reconciliation lists on each side.
RECONCILE_CAP: Final = 200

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

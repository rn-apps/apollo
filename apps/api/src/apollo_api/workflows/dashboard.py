"""Everything Home shows, gathered in one answer (F12.1)."""

from __future__ import annotations

import asyncio
import time
from datetime import datetime
from pathlib import Path
from typing import Final

from pydantic import Field
from rn_forge.web import WireModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.apple.models import AppleStat
from apollo_api.index.actor import LibraryActor
from apollo_api.index.dto import TrackOut
from apollo_api.index.facets import FACETS, FacetValue
from apollo_api.index.reads import get_track
from apollo_api.index.stats import STATS, LibraryStats
from apollo_api.platform.models import AuditEntry, AuditOp
from apollo_api.workflows.checks import errors_summary
from apollo_api.workflows.inbox import InboxFiles

_WEEK: Final = 7 * 86_400
_BATCHES: Final = 5
_GENRES: Final = 5
_PLAYED: Final = 4
_LOVED: Final = 3


class TotalsOut(WireModel):
    """What the library adds up to."""

    tracks: int
    albums: int
    artists: int
    duration_seconds: int
    bytes: int
    formats: dict[str, int]
    avg_bitrate: int
    avg_duration_seconds: float
    added_last7d: int = Field(alias="addedLast7d")


class AttentionOut(WireModel):
    """What needs the owner."""

    failing_checks: int
    by_rule: dict[str, int]
    checked_at: datetime | None
    stale_checks: int
    inbox_staged: int


class BatchOut(WireModel):
    """One audit batch's acts of one kind."""

    batch_id: str
    op: AuditOp
    count: int
    at: datetime
    undone: bool


class AppleTrackOut(WireModel):
    """One track's imported listening statistics."""

    path: str
    title: str
    play_count: int
    rating: int | None
    loved: bool


class AppleOut(WireModel):
    """The imported Music.app statistics."""

    imported_at: datetime | None
    most_played: list[AppleTrackOut]
    most_loved: list[AppleTrackOut]


class DashboardOut(WireModel):
    """The dashboard, without the jobs."""

    totals: TotalsOut
    attention: AttentionOut
    recent_batches: list[BatchOut]
    recently_added: list[TrackOut]
    genres: list[FacetValue]
    apple: AppleOut


def _totals(stats: LibraryStats) -> TotalsOut:
    since = time.time() - _WEEK
    return TotalsOut(
        tracks=stats.tracks,
        albums=stats.albums,
        artists=stats.artists,
        duration_seconds=round(stats.duration_seconds),
        bytes=stats.bytes,
        formats=stats.formats,
        avg_bitrate=stats.avg_bitrate,
        avg_duration_seconds=(
            round(stats.duration_seconds / stats.tracks, 1) if stats.tracks else 0
        ),
        addedLast7d=sum(1 for at in stats.added if at >= since),
    )


async def _recent_batches(
    sessions: async_sessionmaker[AsyncSession],
) -> list[BatchOut]:
    at = func.max(AuditEntry.created_at)
    query = (
        select(
            AuditEntry.batch_id,
            AuditEntry.op,
            func.count(),
            at,
            func.count(AuditEntry.undone_at),
        )
        .group_by(AuditEntry.batch_id, AuditEntry.op)
        .order_by(at.desc(), AuditEntry.batch_id, AuditEntry.op)
        .limit(_BATCHES)
    )
    async with sessions() as session:
        rows = await session.execute(query)
        return [
            BatchOut(batch_id=batch_id, op=op, count=count, at=when, undone=undone > 0)
            for batch_id, op, count, when, undone in rows
        ]


def _apple_track(row: AppleStat) -> AppleTrackOut:
    return AppleTrackOut(
        path=row.path,
        title=Path(row.path).stem,
        play_count=row.play_count,
        rating=row.rating,
        loved=row.loved,
    )


async def _apple(sessions: async_sessionmaker[AsyncSession]) -> AppleOut:
    played = (
        select(AppleStat)
        .where(AppleStat.play_count > 0)
        .order_by(AppleStat.play_count.desc(), AppleStat.path)
        .limit(_PLAYED)
    )
    loved = (
        select(AppleStat)
        .where(AppleStat.loved)
        .order_by(
            AppleStat.rating.desc().nulls_last(),
            AppleStat.play_count.desc(),
            AppleStat.path,
        )
        .limit(_LOVED)
    )
    async with sessions() as session:
        return AppleOut(
            imported_at=await session.scalar(select(func.max(AppleStat.imported_at))),
            most_played=[_apple_track(r) for r in await session.scalars(played)],
            most_loved=[_apple_track(r) for r in await session.scalars(loved)],
        )


async def build_dashboard(
    *,
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    inbox: InboxFiles,
) -> DashboardOut:
    """Gather the dashboard from the snapshots, apollo.db and the inbox."""
    stats = await STATS.get(library)
    genres = await FACETS["genres"].get(library)
    recent = await library.run(
        lambda lib: [get_track(lib, item_id) for item_id in stats.recent_ids]
    )
    checks = await errors_summary(sessions, stats.tracks)
    staged = await asyncio.to_thread(inbox.all)
    return DashboardOut(
        totals=_totals(stats),
        attention=AttentionOut(
            failing_checks=checks.total,
            by_rule=checks.rules,
            checked_at=checks.checked_at,
            stale_checks=checks.stale,
            inbox_staged=len(staged),
        ),
        recent_batches=await _recent_batches(sessions),
        recently_added=[track for track in recent if track is not None],
        genres=list(genres.ranked[:_GENRES]),
        apple=await _apple(sessions),
    )

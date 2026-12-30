"""Apple job handlers: Music.app's statistics (`apple_stats`) and playlists (`apple_sync`)."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast

from rn_forge.sqlalchemy.jobs import JobContext
from rn_forge.web import ValidationFailed
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.apple.library_xml import read_stats
from apollo_api.apple.music import MusicApp
from apollo_api.index.actor import LibraryActor
from apollo_api.platform.errors import JobFailedError, MusicAppError
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.apple_playlists import (
    apply_import,
    import_token,
    plan_import,
)
from apollo_api.workflows.apple_stats import library_paths, replace_stats
from apollo_api.workflows.audit import AuditBatch


async def apple_stats(ctx: JobContext) -> dict[str, Any]:
    """Import the payload's export, else the configured one, else a new one."""
    settings = get_settings()
    given = ctx.payload.get("xmlPath") or settings.music_xml_path
    if given is None:
        xml = settings.reports_path.resolve() / "apple-library.xml"
        music = cast(MusicApp, ctx.resources["music"])
        try:
            await asyncio.to_thread(music.export_library, xml)
        except MusicAppError as exc:
            raise JobFailedError("{}", exc.message) from exc
    else:
        xml = Path(given).expanduser()
        if not xml.is_file():
            raise JobFailedError("Music XML export {} was not found", xml)
    try:
        stats = await asyncio.to_thread(read_stats, xml)
    except ValidationFailed as exc:
        raise JobFailedError("{}", exc.message) from exc
    await ctx.checkpoint()
    imported_at = datetime.now(UTC)
    await replace_stats(
        cast(async_sessionmaker[AsyncSession], ctx.resources["sessions"]),
        stats,
        source=xml,
        imported_at=imported_at,
    )
    library = cast(LibraryActor, ctx.resources["library"])
    ours = await library_paths(library)
    matched = sum(stat.path in ours for stat in stats)
    return {
        "total": len(stats),
        "matched": matched,
        "unmatched": len(stats) - matched,
        "sourcePath": str(xml),
        "importedAt": imported_at.isoformat(),
    }


async def apple_sync(ctx: JobContext) -> dict[str, Any]:
    """Import the export's playlists, if the plan is still the previewed one."""
    xml = Path(ctx.payload["source"])
    sessions = cast(async_sessionmaker[AsyncSession], ctx.resources["sessions"])
    library = cast(LibraryActor, ctx.resources["library"])
    changed = "the export or the playlists changed since the preview"
    if not xml.is_file():
        raise JobFailedError(changed)
    try:
        plan = await plan_import(sessions, library, xml)
    except ValidationFailed as exc:
        raise JobFailedError("{}", exc.message) from exc
    if import_token(xml, plan.states) != ctx.payload.get("planToken"):
        raise JobFailedError(changed)
    await ctx.checkpoint()
    async with AuditBatch(sessions, job_id=ctx.job_id) as batch:
        return await apply_import(batch, sessions, plan.changes)

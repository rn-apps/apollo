"""Check job handlers: the `check` job, and the check that follows a scan."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any, cast

from rn_forge.commons import AppLogger
from rn_forge.commons.runtime.commands import CommandRunner
from rn_forge.sqlalchemy.jobs import JobContext
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.index.actor import LibraryActor
from apollo_api.jobs.library import scan
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.checks import check_tracks, recheck

_LOG = AppLogger.get_logger("apollo.check")


async def _check(
    ctx: JobContext, ids: list[int] | None = None, *, stale_only: bool
) -> int:
    return await check_tracks(
        ids,
        stale_only=stale_only,
        sessions=cast(async_sessionmaker[AsyncSession], ctx.resources["sessions"]),
        library=cast(LibraryActor, ctx.resources["library"]),
        runner=cast(CommandRunner, ctx.resources["runner"]),
        settings=get_settings(),
        ctx=ctx,
    )


async def recheck_after(ctx: JobContext, ids: Iterable[int]) -> None:
    """Recheck the tracks a job touched, without progress or cancellation."""
    await recheck(
        ids,
        sessions=cast(async_sessionmaker[AsyncSession], ctx.resources["sessions"]),
        library=cast(LibraryActor, ctx.resources["library"]),
        runner=cast(CommandRunner, ctx.resources["runner"]),
        settings=get_settings(),
    )


async def check(ctx: JobContext) -> dict[str, Any]:
    """Check the payload's `ids`, or every track; `staleOnly` skips unchanged files."""
    checked = await _check(
        ctx, ctx.payload.get("ids"), stale_only=bool(ctx.payload.get("staleOnly"))
    )
    return {"checked": checked}


async def scan_then_check(ctx: JobContext) -> dict[str, int]:
    """Scan, then check the new and changed files; the result is the scan's."""
    result = await scan(ctx)
    checked = await _check(ctx, stale_only=True)
    _LOG.info("check after scan finished | checked={}", checked)
    return result

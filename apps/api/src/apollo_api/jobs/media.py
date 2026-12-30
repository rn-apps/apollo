"""The media jobs: change what tracks' and staged files hold."""

from __future__ import annotations

import asyncio
from functools import partial
from pathlib import Path
from typing import Any, cast

from beets.library import Library
from rn_forge.commons.fs.paths import PathUtils
from rn_forge.commons.runtime.commands import CommandRunner
from rn_forge.sqlalchemy.jobs import JobContext
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.index.actor import LibraryActor
from apollo_api.jobs.check import recheck_after
from apollo_api.jobs.download import report_percent, run_cancellable
from apollo_api.jobs.notes import progress_note
from apollo_api.media.ytdlp import YtDlp, YtDlpError
from apollo_api.platform.errors import (
    ApolloError,
    FileMissingError,
    InvalidSourceError,
    JobFailedError,
)
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.artwork import apply_item_artwork, plan_item_artwork
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.replacement import (
    apply_replace,
    destination_for,
    require_source,
)
from apollo_api.workflows.trim import apply_trim


async def artwork(ctx: JobContext) -> dict[str, Any]:
    """Embed the staged picture in the payload's tracks, as one audit batch."""
    sessions = cast(async_sessionmaker[AsyncSession], ctx.resources["sessions"])
    library = cast(LibraryActor, ctx.resources["library"])
    ids: list[int] = ctx.payload["ids"]
    url: str | None = ctx.payload["url"]
    upload = Path(ctx.payload["upload"])
    failed: list[dict[str, Any]] = []
    changed = 0
    touched: list[int] = []
    try:
        data = await asyncio.to_thread(upload.read_bytes)
        async with AuditBatch(sessions, job_id=ctx.job_id) as batch:
            for done, item_id in enumerate(ids, start=1):
                await ctx.checkpoint()
                try:
                    # Planned again: the file may have changed since the request.
                    item, _ = await library.run(
                        partial(plan_item_artwork, item_id=item_id, data=data, url=url)
                    )
                    if item is not None:
                        touched.append(item_id)
                        error = await apply_item_artwork(
                            batch,
                            item,
                            data,
                            url=url,
                            library=library,
                            settings=get_settings(),
                        )
                        if error is None:
                            changed += 1
                        else:
                            failed.append({"id": item_id, "reason": error})
                except (FileMissingError, LookupError, OSError) as exc:
                    failed.append({"id": item_id, "reason": str(exc)})
                await ctx.progress(done, len(ids), progress_note(done, len(ids)))
    finally:
        await recheck_after(ctx, touched)
        await asyncio.to_thread(PathUtils.delete, upload)
    return {"batchId": batch.id, "changed": changed, "failed": failed}


async def _unchanged(
    ctx: JobContext, library: LibraryActor, mtime_ns: int
) -> tuple[Path, Path, str]:
    """Return the payload's file, its root and its shown path, if unchanged."""
    settings = get_settings()
    item_id: int | None = ctx.payload["id"]
    if item_id is None:
        root = settings.inbox_path
        relative: str = ctx.payload["path"]
        current = PathUtils.assert_within(root, root / relative)
        shown = relative
    else:
        root = settings.library_root

        def locate(lib: Library) -> Path | None:
            item = lib.get_item(item_id)
            return None if item is None else Path(item.filepath)

        current = await library.run(locate)
        shown = str(current)
    if (
        current is None
        or not current.is_file()
        or current.stat().st_mtime_ns != mtime_ns
    ):
        raise JobFailedError("the file changed since the preview")
    return current, root, shown


async def trim(ctx: JobContext) -> dict[str, Any]:
    """Trim the payload's track or staged file, if unchanged since the preview."""
    sessions = cast(async_sessionmaker[AsyncSession], ctx.resources["sessions"])
    library = cast(LibraryActor, ctx.resources["library"])
    runner = cast(CommandRunner, ctx.resources["runner"])
    settings = get_settings()
    item_id: int | None = ctx.payload["id"]
    current, root, shown = await _unchanged(ctx, library, ctx.payload["mtimeNs"])
    work = settings.work_path / "trim" / ctx.job_id
    try:
        work.mkdir(parents=True, exist_ok=True)
        await ctx.checkpoint()
        async with AuditBatch(sessions, job_id=ctx.job_id) as batch:
            error = await apply_trim(
                batch,
                current,
                start=ctx.payload["start"],
                end=ctx.payload["end"],
                work=work,
                item_id=item_id,
                root=root,
                trash=settings.trash_path,
                library=library,
                runner=runner,
            )
    finally:
        await asyncio.to_thread(PathUtils.delete, work)
    if item_id is not None:
        await recheck_after(ctx, [item_id])
    if error is not None:
        raise JobFailedError("{}", error)
    return {"batchId": batch.id, "path": shown}


async def replace(ctx: JobContext) -> dict[str, Any]:
    """Replace the payload's file from its source, if unchanged since the preview."""
    sessions = cast(async_sessionmaker[AsyncSession], ctx.resources["sessions"])
    library = cast(LibraryActor, ctx.resources["library"])
    runner = cast(CommandRunner, ctx.resources["runner"])
    ytdlp = cast(YtDlp, ctx.resources["ytdlp"])
    settings = get_settings()
    item_id: int | None = ctx.payload["id"]
    url: str | None = ctx.payload["sourceUrl"]
    given: str = url or ctx.payload["sourcePath"]
    work = settings.work_path / "replace" / ctx.job_id
    try:
        current, root, shown = await _unchanged(ctx, library, ctx.payload["current"])
        work.mkdir(parents=True, exist_ok=True)
        if url is None:
            source = await asyncio.to_thread(
                require_source, given, settings, target=current
            )
            if source.stat().st_mtime_ns != ctx.payload["sourceMtimeNs"]:
                raise JobFailedError("the source changed since the preview")
        else:
            call = ytdlp.download(
                url,
                work,
                on_percent=report_percent(ctx),
                audio_format="flac>flac/mp3>mp3/m4a>m4a/mp3",
            )
            source = await run_cancellable(ctx, call)
        await ctx.checkpoint()
        async with AuditBatch(sessions, job_id=ctx.job_id) as batch:
            error = await apply_replace(
                batch,
                current,
                source,
                force=ctx.payload["force"],
                work=work,
                item_id=item_id,
                root=root,
                trash=settings.trash_path,
                library=library,
                runner=runner,
            )
        if item_id is not None:
            await recheck_after(ctx, [item_id])
        if error is not None:
            raise JobFailedError("{}", error)
        suffix = source.suffix
    except (JobFailedError, InvalidSourceError, YtDlpError) as exc:
        reason = exc.message if isinstance(exc, ApolloError) else str(exc)
        await ctx.log("error", f"{given}: {reason}")
        raise JobFailedError("{}", reason) from exc
    finally:
        await asyncio.to_thread(PathUtils.delete, work)
    # The staged path is relative, the track's absolute; both take the new suffix.
    return {
        "batchId": batch.id,
        "path": destination_for(Path(shown), suffix).as_posix(),
    }

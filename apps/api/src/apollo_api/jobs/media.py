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
from apollo_api.jobs.notes import progress_note
from apollo_api.platform.errors import FileMissingError, JobFailedError
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.artwork import apply_item_artwork, plan_item_artwork
from apollo_api.workflows.audit import AuditBatch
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
        await asyncio.to_thread(PathUtils.delete, upload)
    return {"batchId": batch.id, "changed": changed, "failed": failed}


async def trim(ctx: JobContext) -> dict[str, Any]:
    """Trim the payload's track or staged file, if unchanged since the preview."""
    sessions = cast(async_sessionmaker[AsyncSession], ctx.resources["sessions"])
    library = cast(LibraryActor, ctx.resources["library"])
    runner = cast(CommandRunner, ctx.resources["runner"])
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
        or current.stat().st_mtime_ns != ctx.payload["mtimeNs"]
    ):
        raise JobFailedError("the file changed since the preview")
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
    if error is not None:
        raise JobFailedError("{}", error)
    return {"batchId": batch.id, "path": shown}

"""Promote job handler: the `inbox_promote` job applies one previewed promotion."""

from __future__ import annotations

from functools import partial
from pathlib import Path
from typing import Any, cast

from rn_forge.sqlalchemy.jobs import JobContext
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.apple.music import MusicApp
from apollo_api.index.actor import LibraryActor
from apollo_api.jobs.check import recheck_after
from apollo_api.jobs.notes import progress_note
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.promote import promote_file


async def inbox_promote(ctx: JobContext) -> dict[str, Any]:
    """Move the payload's staged files into the library, as one audit batch."""
    sessions = cast(async_sessionmaker[AsyncSession], ctx.resources["sessions"])
    library = cast(LibraryActor, ctx.resources["library"])
    settings = get_settings()
    music = (
        cast(MusicApp, ctx.resources["music"])
        if ctx.payload.get("addToMusic", False)
        else None
    )
    files: list[dict[str, Any]] = ctx.payload["files"]
    failed: list[dict[str, Any]] = []
    total = len(files)
    promoted = 0
    added_ids: list[int] = []
    try:
        async with AuditBatch(sessions, job_id=ctx.job_id) as batch:
            for done, file in enumerate(files, start=1):
                await ctx.checkpoint()
                source = settings.inbox_path / file["path"]
                destination = Path(file["destination"])
                async with batch.step(
                    AuditOp.INBOX_PROMOTE,
                    path_before=str(source),
                    path_after=str(destination),
                ) as step:
                    added = await library.run(
                        partial(
                            promote_file,
                            source=source,
                            destination=destination,
                            mtime_ns=file["mtimeNs"],
                            settings=settings,
                            music=music,
                        )
                    )
                    added_ids.append(added.item_id)
                    step.updates["item_id"] = added.item_id
                    if added.music_id is not None:
                        step.updates["tags_after"] = {
                            "music_persistent_id": added.music_id
                        }
                if step.error is None:
                    promoted += 1
                else:
                    failed.append({"path": file["path"], "reason": step.error})
                await ctx.progress(done, total, progress_note(done, total))
    finally:
        await recheck_after(ctx, added_ids)
    return {"batchId": batch.id, "promoted": promoted, "failed": failed}

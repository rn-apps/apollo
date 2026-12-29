"""Intake job handler: the `intake` job copies previewed files into the inbox."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

from rn_forge.sqlalchemy.jobs import JobContext

from apollo_api.jobs.notes import progress_note
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.intake import copy_file, new_folder


async def intake(ctx: JobContext) -> dict[str, Any]:
    """Copy the payload's files into a new inbox folder, recording those that fail."""
    files: list[dict[str, str]] = ctx.payload["files"]
    total = len(files)
    folder: Path | None = None
    copied = 0
    failed: list[dict[str, str]] = []
    for done, file in enumerate(files, start=1):
        await ctx.checkpoint()
        if folder is None:
            folder = new_folder(get_settings().inbox_path, ctx.payload["folder"])
        source = Path(file["source"])
        try:
            await asyncio.to_thread(copy_file, source, folder / file["target"])
        except OSError as exc:
            failed.append({"path": file["source"], "reason": str(exc.strerror or exc)})
        else:
            copied += 1
        await ctx.progress(done, total, progress_note(done, total))
    return {
        "folder": None if folder is None else folder.name,
        "copied": copied,
        "failed": failed,
    }

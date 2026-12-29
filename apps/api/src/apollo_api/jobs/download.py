"""Download job handler: the `download` job fetches one URL into the inbox."""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import Awaitable, Callable, Coroutine
from pathlib import Path
from typing import Any, cast

from rn_forge.sqlalchemy.jobs import JobContext

from apollo_api.index.mutations import write_file_tags
from apollo_api.media.sidecar import read_sidecar, write_sidecar
from apollo_api.media.ytdlp import YtDlp, YtDlpError
from apollo_api.platform.errors import JobFailedError
from apollo_api.platform.settings import get_settings


def _clean(folder: Path) -> None:
    """Delete this job's folder and every file in it."""
    for path in folder.iterdir():
        path.unlink()
    folder.rmdir()


def report_percent(ctx: JobContext) -> Callable[[int], Awaitable[None]]:
    """Return the progress callback for a download's percentages."""

    async def on_percent(percent: int) -> None:
        await ctx.checkpoint()
        await ctx.progress(percent, 100, f"{percent}%")

    return on_percent


async def run_cancellable[T](ctx: JobContext, call: Coroutine[Any, Any, T]) -> T:
    """Run `call`, stopping it when the job is cancelled, even while it is silent."""
    task = asyncio.create_task(call)
    try:
        while not task.done():
            await asyncio.wait({task}, timeout=0.2)
            if not task.done() and await ctx.cancelled():
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await task
                await ctx.checkpoint()
        return task.result()
    finally:
        # Shutdown: the process must be gone before the folder is cleaned.
        if not task.done():
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task


def _stamp(path: Path, url: str, job_id: str) -> str | None:
    """Mark the sidecar and tags with where the file came from; return its title."""
    info = read_sidecar(path)
    info["apollo_job_id"] = job_id
    # Sidecar first: the tag write changes the mtime the inbox cache is keyed on.
    write_sidecar(path, info)
    title = info.get("track") or info.get("title")
    tags = {"title": title, "artist": info.get("artist") or info.get("uploader")}
    write_file_tags(
        path,
        {k: v for k, v in tags.items() if v}
        | {"apollo_source": url, "apollo_needs_review": "1"},
    )
    return title or None


async def download(ctx: JobContext) -> dict[str, Any]:
    """Download the payload's URL into a new inbox folder named for the job."""
    url: str = ctx.payload["url"]
    inbox = get_settings().inbox_path
    folder = inbox / ctx.job_id
    folder.mkdir(parents=True, exist_ok=True)
    try:
        ytdlp = cast(YtDlp, ctx.resources["ytdlp"])
        call = ytdlp.download(url, folder, on_percent=report_percent(ctx))
        path = await run_cancellable(ctx, call)
        title = await asyncio.to_thread(_stamp, path, url, ctx.job_id)
        await ctx.log("info", f"Downloaded {title or url}")
    except YtDlpError as exc:
        await ctx.log("error", f"{url}: {exc}")
        _clean(folder)
        raise JobFailedError("{}", str(exc)) from exc
    except BaseException:
        _clean(folder)
        raise
    return {
        "folder": ctx.job_id,
        "downloaded": 1,
        "playlistTitle": None,
        "entries": [
            {
                "url": url,
                "title": title,
                "state": "succeeded",
                "path": path.resolve().relative_to(inbox.resolve()).as_posix(),
                "error": None,
            }
        ],
    }

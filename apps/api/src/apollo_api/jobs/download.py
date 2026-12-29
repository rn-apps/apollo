"""Download job handler: the `download` job fetches a video or playlist into the inbox."""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import Awaitable, Callable, Coroutine
from pathlib import Path
from typing import Any, Final, cast

from rn_forge.sqlalchemy.jobs import JobContext

from apollo_api.index.mutations import write_file_tags
from apollo_api.jobs.notes import progress_note
from apollo_api.media.sidecar import read_sidecar, sidecar_path, write_sidecar
from apollo_api.media.ytdlp import Entry, YtDlp, YtDlpError
from apollo_api.platform.errors import JobFailedError
from apollo_api.platform.settings import get_settings

PLAYLIST_LIMIT: Final = 200


def _delete_unfinished(folder: Path, finished: dict[Path, dict[str, Any]]) -> None:
    """Delete every file that is not a finished audio file or its sidecar."""
    keep = {p.name for audio in finished for p in (audio, sidecar_path(audio))}
    for path in folder.iterdir():
        if path.name not in keep:
            path.unlink()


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


def _stamp(path: Path, url: str, job_id: str, track: int | None) -> dict[str, Any]:
    """Mark the sidecar and tags with where the file came from; return the sidecar."""
    info = read_sidecar(path)
    info["apollo_job_id"] = job_id
    if track is not None:
        info["playlist_index"] = track
    # Sidecar first: the tag write changes the mtime the inbox cache is keyed on.
    write_sidecar(path, info)
    tags = {
        "title": info.get("track") or info.get("title"),
        "artist": info.get("artist") or info.get("uploader"),
        "track": track,
    }
    write_file_tags(
        path,
        {k: v for k, v in tags.items() if v}
        | {"apollo_source": url, "apollo_needs_review": "1"},
    )
    return info


async def _entry(
    ctx: JobContext,
    folder: Path,
    entry: Entry,
    *,
    done: int,
    total: int,
    track: int | None,
    finished: dict[Path, dict[str, Any]],
) -> dict[str, Any]:
    """Download one entry, add its file to `finished` and return its result."""
    note = f"{progress_note(done + 1, total)}: {entry.title}"[:300]

    async def on_percent(percent: int) -> None:
        await ctx.checkpoint()
        await ctx.progress(done * 100 + percent, total * 100, note)

    ytdlp = cast(YtDlp, ctx.resources["ytdlp"])
    result: dict[str, Any] = {"url": entry.url, "title": entry.title}
    try:
        call = ytdlp.download(entry.url, folder, on_percent=on_percent)
        path = await run_cancellable(ctx, call)
        if path in finished:
            # yt-dlp has overwritten the earlier entry's sidecar.
            write_sidecar(path, finished[path])
            raise YtDlpError("same file name as an earlier entry")
        info = await asyncio.to_thread(_stamp, path, entry.url, ctx.job_id, track)
    except YtDlpError as exc:
        await ctx.log("error", f"{entry.url}: {exc}")
        _delete_unfinished(folder, finished)
        return result | {"state": "failed", "path": None, "error": str(exc)}
    finished[path] = info
    title = info.get("track") or info.get("title")
    await ctx.log("info", f"Downloaded {title or entry.url}")
    inbox = get_settings().inbox_path
    return result | {
        "title": title or entry.title,
        "state": "succeeded",
        "path": path.resolve().relative_to(inbox.resolve()).as_posix(),
        "error": None,
    }


async def download(ctx: JobContext) -> dict[str, Any]:
    """Download the payload's URL into a new inbox folder named for the job."""
    url: str = ctx.payload["url"]
    folder = get_settings().inbox_path / ctx.job_id
    folder.mkdir(parents=True, exist_ok=True)
    finished: dict[Path, dict[str, Any]] = {}
    try:
        ytdlp = cast(YtDlp, ctx.resources["ytdlp"])
        await ctx.progress(0, 1, "Listing")
        try:
            listing = await run_cancellable(ctx, ytdlp.listing(url))
        except YtDlpError as exc:
            await ctx.log("error", f"{url}: {exc}")
            raise JobFailedError("{}", str(exc)) from exc
        playlist = listing.entries is not None
        entries = [Entry(url, url)] if listing.entries is None else listing.entries
        total = len(entries)
        if total > PLAYLIST_LIMIT:
            raise JobFailedError(
                "playlist has {} entries; the limit is {}", total, PLAYLIST_LIMIT
            )
        if not entries:
            raise JobFailedError("playlist has no entries")
        results: list[dict[str, Any]] = []
        for done, entry in enumerate(entries):
            await ctx.checkpoint()
            track = done + 1 if playlist else None
            results.append(
                await _entry(
                    ctx,
                    folder,
                    entry,
                    done=done,
                    total=total,
                    track=track,
                    finished=finished,
                )
            )
        if not finished:
            raise JobFailedError("{}", results[0]["error"])
    except BaseException:
        # Finished files stay; a folder without one goes.
        _delete_unfinished(folder, finished)
        if not finished:
            folder.rmdir()
        raise
    return {
        "folder": ctx.job_id,
        "downloaded": len(finished),
        "playlistTitle": listing.title,
        "entries": results,
    }

"""Library job handlers: the `scan` job indexes the audio files under the library root."""

from __future__ import annotations

import asyncio
from functools import partial
from typing import Final, cast

from rn_forge.commons import AppLogger
from rn_forge.sqlalchemy.jobs import JobContext

from apollo_api.index.actor import LibraryActor
from apollo_api.index.scan import add_paths, audio_paths, untracked_paths
from apollo_api.jobs.notes import progress_note
from apollo_api.platform.settings import get_settings

SCAN_BATCH: Final = 50

_LOG = AppLogger.get_logger("apollo.scan")


async def scan(ctx: JobContext) -> dict[str, int]:
    """Index untracked audio files under the library root in batches, reporting progress."""
    root = get_settings().library_root
    if not root.is_dir():
        raise FileNotFoundError(f"library root {root} does not exist")
    library = cast(LibraryActor, ctx.resources["library"])
    found = await asyncio.to_thread(audio_paths, root)
    paths = await library.run(lambda lib: untracked_paths(lib, found))
    total = len(paths)
    await ctx.progress(0, total, progress_note(0, total))
    added = 0
    unreadable = 0
    for start in range(0, total, SCAN_BATCH):
        await ctx.checkpoint()
        batch = paths[start : start + SCAN_BATCH]
        counts = await library.run(partial(add_paths, paths=batch))
        added += counts.added
        unreadable += counts.unreadable
        done = start + len(batch)
        await ctx.progress(done, total, progress_note(done, total))
    _LOG.info(
        "scan finished | found={} | added={} | unreadable={}",
        len(found),
        added,
        unreadable,
    )
    return {"added": added}

"""Audited playlist changes, and the track titles their previews show."""

from __future__ import annotations

from collections.abc import Iterable

from beets.library import Library
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.platform.models import AuditOp
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.playlist_rows import Row, ref, write_row


async def change_playlist(
    batch: AuditBatch,
    sessions: async_sessionmaker[AsyncSession],
    pid: str,
    before: Row | None,
    after: Row | None,
) -> str | None:
    """Turn `before` into `after` as one audited step; return why it failed, if it did."""
    async with batch.step(
        AuditOp.PLAYLIST_WRITE,
        path_before=ref(pid),
        path_after=ref(pid),
        tags_before=before,
        tags_after=after,
    ) as step:
        await write_row(sessions, pid, before, after)
    return step.error


def titles(lib: Library, ids: Iterable[int]) -> dict[int, str]:
    """Map each id the library has to "title — artist"."""
    found = {item_id: lib.get_item(item_id) for item_id in set(ids)}
    return {
        item_id: f"{item.title} — {item.artist}"
        for item_id, item in found.items()
        if item is not None
    }

"""A playlist as a plain row: read, write and diff, for routes, audit and undo."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Any, Final

from rn_forge.web import DomainConflict
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.platform.models import utcnow
from apollo_api.workflows.models import Playlist, PlaylistKind, PlaylistTrack
from apollo_api.workflows.plans import TagValue

type Row = dict[str, Any]

CHANGED: Final = "playlist changed since this batch"
LIST_LIMIT: Final = 50

_COLUMNS: Final = (
    "name",
    "kind",
    "query",
    "description",
    "apple_persistent_id",
    "export_path",
    "apple_imported_at",
)


def ref(pid: str) -> str:
    """Return a playlist's audit path."""
    return f"playlist:{pid}"


async def load_row(sessions: async_sessionmaker[AsyncSession], pid: str) -> Row | None:
    """Return the playlist as a whole row, or `None` when there is none."""
    async with sessions() as session:
        playlist = await session.get(Playlist, pid)
        if playlist is None:
            return None
        ids = await session.execute(
            select(PlaylistTrack.item_id)
            .where(PlaylistTrack.playlist_id == pid)
            .order_by(PlaylistTrack.position, PlaylistTrack.id)
        )
        imported = playlist.apple_imported_at
        return {
            "name": playlist.name,
            "kind": playlist.kind.value,
            "query": playlist.query,
            "description": playlist.description,
            "apple_persistent_id": playlist.apple_persistent_id,
            "export_path": playlist.export_path,
            "apple_imported_at": None if imported is None else imported.isoformat(),
            "ids": list(ids.scalars()),
        }


async def check_name(
    sessions: async_sessionmaker[AsyncSession], pid: str, name: str
) -> None:
    """Raise `DomainConflict` when another playlist has the name."""
    async with sessions() as session:
        taken = await session.execute(
            select(Playlist.id).where(Playlist.name == name, Playlist.id != pid)
        )
        if taken.first() is not None:
            raise DomainConflict("a playlist named {} already exists", name)


def _values(row: Row) -> Row:
    """Return the row's column values as the model takes them."""
    values = {key: row[key] for key in _COLUMNS if key in row}
    if "kind" in values:
        values["kind"] = PlaylistKind(values["kind"])
    if values.get("apple_imported_at") is not None:
        values["apple_imported_at"] = datetime.fromisoformat(
            values["apple_imported_at"]
        )
    return values


def _memberships(pid: str, ids: Sequence[int]) -> list[PlaylistTrack]:
    return [
        PlaylistTrack(playlist_id=pid, item_id=item_id, position=position)
        for position, item_id in enumerate(ids)
    ]


async def write_row(
    sessions: async_sessionmaker[AsyncSession],
    pid: str,
    before: Row | None,
    after: Row | None,
) -> None:
    """Insert, delete or partly update the playlist, turning `before` into `after`."""
    if after is not None and "name" in after:
        await check_name(sessions, pid, after["name"])
    members = delete(PlaylistTrack).where(PlaylistTrack.playlist_id == pid)
    async with sessions() as session:
        if after is None:
            await session.execute(members)
            await session.execute(delete(Playlist).where(Playlist.id == pid))
        elif before is None:
            session.add(Playlist(id=pid, **_values(after)))
            await session.flush()
            session.add_all(_memberships(pid, after["ids"]))
        else:
            playlist = await session.get(Playlist, pid)
            assert playlist is not None
            for key, value in _values(after).items():
                setattr(playlist, key, value)
            if "ids" in after:
                playlist.updated_at = utcnow()
                await session.execute(members)
                await session.flush()
                session.add_all(_memberships(pid, after["ids"]))
        await session.commit()


async def undo_refusal(
    sessions: async_sessionmaker[AsyncSession],
    pid: str,
    *,
    before: Row | None,
    after: Row | None,
    current: Row | None,
) -> str | None:
    """Return why the write from `before` to `after` cannot be reversed, or None."""
    message = _changed(pid, after, current)
    if message is None and before is not None and "name" in before:
        try:
            await check_name(sessions, pid, before["name"])
        except DomainConflict:
            return f"another playlist is now named {before['name']}"
    return message


def _changed(pid: str, after: Row | None, current: Row | None) -> str | None:
    if after is None:
        return None if current is None else CHANGED
    if current is None:
        return f"playlist {pid} no longer exists"
    if any(current[key] != value for key, value in after.items()):
        return CHANGED
    return None


def _capped(lines: list[str]) -> list[str]:
    if len(lines) <= LIST_LIMIT:
        return lines
    return [*lines[:LIST_LIMIT], f"and {len(lines) - LIST_LIMIT} more"]


def diff_rows(
    titles: Mapping[int, str], before: Row | None, after: Row | None
) -> tuple[dict[str, TagValue], dict[str, TagValue]]:
    """Return what differs between two rows, as a plan item's before and after."""
    old: dict[str, TagValue] = {}
    new: dict[str, TagValue] = {}
    for key in ("name", "query", "description"):
        was, now = (before or {}).get(key), (after or {}).get(key)
        if was != now:
            old[key], new[key] = was, now
    smart = "smart" in {(row or {}).get("kind") for row in (before, after)}
    if smart:
        old["kind"] = None if before is None else "smart"
        new["kind"] = None if after is None else "smart"

    def title(item_id: int) -> str:
        return titles.get(item_id, f"missing track {item_id}")

    was_ids: list[int] = (before or {}).get("ids", [])
    now_ids: list[int] = (after or {}).get("ids", [])
    created_or_deleted = before is None or after is None
    if len(was_ids) != len(now_ids) or (created_or_deleted and not smart):
        old["tracks"] = None if before is None else len(was_ids)
        new["tracks"] = None if after is None else len(now_ids)
    if was_ids == now_ids:
        return old, new
    kept, had = set(now_ids), set(was_ids)
    removed = [title(i) for i in was_ids if i not in kept]
    added = [title(i) for i in now_ids if i not in had]
    if removed:
        old["removed"], new["removed"] = _capped(removed), None
    if added:
        old["added"], new["added"] = None, _capped(added)
    if not removed and not added:
        moved = [
            n for n, pair in enumerate(zip(was_ids, now_ids)) if pair[0] != pair[1]
        ]
        span = range(moved[0], moved[-1] + 1)
        old["order"] = _capped([f"{n + 1}. {title(was_ids[n])}" for n in span])
        new["order"] = _capped([f"{n + 1}. {title(now_ids[n])}" for n in span])
    return old, new

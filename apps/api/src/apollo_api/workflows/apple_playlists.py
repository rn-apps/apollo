"""Plan and apply the import of Music.app's playlists (ADR-0017)."""

from __future__ import annotations

import asyncio
import os
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, NamedTuple, cast

from beets.library import Library
from rn_forge.commons.fs.documents import JsonUtils
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.apple.library_xml import ApplePlaylist, path_key, read_export
from apollo_api.index.actor import LibraryActor
from apollo_api.platform.models import new_id
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.models import Playlist, PlaylistKind
from apollo_api.workflows.plans import (
    PlanItemOut,
    RefusalOut,
    TargetState,
    plan_token,
)
from apollo_api.workflows.playlist_rows import (
    Row,
    diff_rows,
    load_row,
    ref,
    write_row,
)
from apollo_api.workflows.playlists import change_playlist, titles


class Change(NamedTuple):
    """One exported playlist against apollo's rows.

    A new one has no `playlist_id` and no `before`; an existing one holds only the
    differing keys, and none when it is up to date.
    """

    playlist_id: str | None
    name: str
    before: Row | None
    after: Row
    #: Members apollo has no track for.
    unmatched: int = 0


@dataclass(frozen=True)
class ImportPlan:
    """What an import would do, and the states its token covers."""

    changes: list[Change]
    refusals: list[RefusalOut]
    states: list[TargetState]


def import_token(xml: Path, states: Sequence[TargetState]) -> str:
    """Return the plan token of an import from `xml`."""
    return plan_token("apple.import-playlists", {"source": str(xml)}, states)


def _item_ids(lib: Library) -> dict[str, int]:
    return {
        path_key(os.fsdecode(item.filepath)): cast(int, item.id) for item in lib.items()
    }


def _match(
    playlists: Sequence[ApplePlaylist], rows: Sequence[Playlist]
) -> list[str | None]:
    """Return each playlist's row id: by persistent id, else by an unclaimed name."""
    by_persistent = {
        row.apple_persistent_id: row.id for row in rows if row.apple_persistent_id
    }
    unclaimed = {
        row.name: row.id
        for row in rows
        if row.apple_persistent_id is None and row.kind is PlaylistKind.STATIC
    }
    matched: list[str | None] = []
    for playlist in playlists:
        key = playlist.persistent_id
        pid = None if key is None else by_persistent.pop(key, None)
        matched.append(pid or unclaimed.pop(playlist.name, None))
    return matched


def _free_name(name: str, taken: set[str]) -> str:
    candidate, n = name, 1
    while candidate in taken:
        n += 1
        candidate = f"{name} ({n})"
    taken.add(candidate)
    return candidate


def _description(playlist: ApplePlaylist, exported: str) -> str | None:
    if not playlist.smart:
        return None
    return (
        f"Snapshot of the Music.app smart playlist '{playlist.name}'"
        f" as exported {exported}."
    )


def _differences(
    playlist: ApplePlaylist, current: Row, ids: list[int], exported: str
) -> Row:
    after: Row = {}
    if current["ids"] != ids:
        after["ids"] = ids
        # Only with the tracks: the date in it moves with every export.
        if playlist.smart:
            after["description"] = _description(playlist, exported)
    if current["apple_persistent_id"] != playlist.persistent_id:
        after["apple_persistent_id"] = playlist.persistent_id
    return {key: value for key, value in after.items() if current[key] != value}


async def plan_import(
    sessions: async_sessionmaker[AsyncSession], library: LibraryActor, xml: Path
) -> ImportPlan:
    """Compare the export's playlists with apollo's; write nothing.

    Raises:
        ValidationFailed: The file is not a readable library export.
    """
    mtime_ns = xml.stat().st_mtime_ns
    exported, playlists = await asyncio.to_thread(read_export, xml)
    known = await library.run(_item_ids)
    async with sessions() as session:
        rows = list((await session.execute(select(Playlist))).scalars())
    names = {row.id: row.name for row in rows}
    taken = set(names.values())
    changes: list[Change] = []
    refusals: list[RefusalOut] = []
    states = [TargetState(0, str(xml), mtime_ns, None)]
    # A smart one is linked by a push, but its query decides its tracks.
    smart = {row.id for row in rows if row.kind is PlaylistKind.SMART}
    for playlist, pid in zip(playlists, _match(playlists, rows), strict=True):
        if pid in smart:
            continue
        found = [known[path] for path in playlist.paths if path in known]
        ids = list(dict.fromkeys(found))
        lost = playlist.missing + len(playlist.paths) - len(found)
        current = None if pid is None else await load_row(sessions, pid)
        if current is None:
            name = _free_name(playlist.name, taken)
            change = Change(
                None,
                name,
                None,
                {
                    "name": name,
                    "kind": "static",
                    "query": None,
                    "description": _description(playlist, exported),
                    "apple_persistent_id": playlist.persistent_id,
                    "ids": ids,
                },
                lost,
            )
        else:
            assert pid is not None
            name = names[pid]
            after = _differences(playlist, current, ids, exported)
            before = {key: current[key] for key in after}
            change = Change(pid, name, before, after, lost)
        changes.append(change)
        if lost:
            refusals.append(
                RefusalOut(
                    id=0,
                    code="unmatched",
                    message=f"Playlist: {name}: {lost} tracks are not in the library",
                )
            )
        states.append(
            TargetState(
                0,
                ref(pid or f"new:{name}"),
                0,
                JsonUtils.serialize([current, change.after], sort_keys=True),
            )
        )
    return ImportPlan(changes, refusals, states)


async def plan_items(
    library: LibraryActor, changes: Sequence[Change]
) -> list[PlanItemOut]:
    """Return the preview's items: the playlists that would differ."""
    differing = [change for change in changes if change.after]
    ids = [
        item_id
        for change in differing
        for row in (change.before, change.after)
        for item_id in (row or {}).get("ids", [])
    ]
    found = await library.run(lambda lib: titles(lib, ids))
    items: list[PlanItemOut] = []
    for change in differing:
        old, new = diff_rows(found, change.before, change.after)
        if change.before is not None and "apple_persistent_id" in change.after:
            # So that linking a row to its Music.app playlist alone still applies.
            old["musicApp"], new["musicApp"] = None, "linked"
        items.append(
            PlanItemOut(id=0, path=f"Playlist: {change.name}", before=old, after=new)
        )
    return items


async def apply_import(
    batch: AuditBatch,
    sessions: async_sessionmaker[AsyncSession],
    changes: Sequence[Change],
) -> dict[str, Any]:
    """Write the plan's changes and stamp every playlist it imported."""
    imported_at = datetime.now(UTC).isoformat()
    imported = created = overwritten = 0
    for change in changes:
        pid = change.playlist_id or new_id()
        if change.after:
            error = await change_playlist(
                batch, sessions, pid, change.before, change.after
            )
            if error is not None:
                continue
        # Not audited, so undo does not mistake the stamp for a later change.
        await write_row(sessions, pid, {}, {"apple_imported_at": imported_at})
        imported += 1
        if change.before is None:
            created += 1
        elif "ids" in change.after and set(change.before["ids"]) - set(
            change.after["ids"]
        ):
            overwritten += 1
    return {
        "batchId": batch.id,
        "imported": imported,
        "created": created,
        "overwritten": overwritten,
        "unmatched": sum(change.unmatched for change in changes),
    }

"""Audited annotation writes, and keeping one when its artist or album moves."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path

from beets.library import Library
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.index.actor import LibraryActor
from apollo_api.index.annotations import album_key, annotation_key
from apollo_api.index.facets import split_artists
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import Settings
from apollo_api.workflows.annotation_rows import (
    KEY_COLUMNS,
    Kind,
    Row,
    load_row,
    ref,
    refresh_no_split,
    replace_row,
)
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.plans import PlanItemOut


async def change_row(
    batch: AuditBatch,
    *,
    sessions: async_sessionmaker[AsyncSession],
    kind: Kind,
    before: Row | None,
    after: Row | None,
) -> str | None:
    """Replace one row as an audited step; return why it failed, or None."""
    column = KEY_COLUMNS[kind]
    old = None if before is None else str(before[column])
    new = None if after is None else str(after[column])
    key = old if old is not None else str(new)
    async with batch.step(
        AuditOp.ANNOTATION_WRITE,
        path_before=ref(kind, key),
        path_after=ref(kind, new if new is not None else key),
        tags_before=before,
        tags_after=after,
    ) as step:
        await replace_row(sessions, kind, remove=old, add=after)
    if kind == "artist":
        await refresh_no_split(sessions)
    return step.error


def _renames(applied: Sequence[PlanItemOut]) -> dict[str, dict[str, str]]:
    """Map each old artist key to the new keys and names the items propose for it."""
    proposed: dict[str, dict[str, str]] = {}
    for item in applied:
        for field in ("albumartist", "artist"):
            before, after = item.before.get(field), item.after.get(field)
            if not (isinstance(before, str) and isinstance(after, str)):
                continue
            if not (before and after):
                continue
            pairs = [(before, after)]
            if field == "artist":
                olds, news = split_artists(before), split_artists(after)
                if len(olds) == len(news):
                    pairs += zip(olds, news, strict=True)
            for old, new in pairs:
                old_key, new_key = annotation_key(old), annotation_key(new)
                if old_key != new_key:
                    proposed.setdefault(old_key, {})[new_key] = new.strip()
    return proposed


def _carried(lib: Library) -> set[str]:
    """Return the key of every artist name a track still carries."""
    keys: set[str] = set()
    for item in lib.items():
        artist = str(item.get("artist") or "")
        names = (str(item.get("albumartist") or ""), artist, *split_artists(artist))
        keys.update(annotation_key(name) for name in names)
    return keys


def _folder_moves(applied: Sequence[PlanItemOut], root: Path) -> dict[str, str]:
    """Map each old album key to the one new key the items' moves propose for it."""
    proposed: dict[str, set[str]] = {}
    for item in applied:
        if item.relocation is None:
            continue
        old = album_key(Path(item.relocation.source), root)
        new = album_key(Path(item.relocation.destination), root)
        if old is not None and new is not None and old != new:
            proposed.setdefault(old, set()).add(new)
    return {old: news.pop() for old, news in proposed.items() if len(news) == 1}


def _folders(lib: Library, root: Path) -> dict[str, tuple[str, str]]:
    """Map the key of every folder that holds a track to the track's album names."""
    folders: dict[str, tuple[str, str]] = {}
    for item in lib.items():
        key = album_key(item.filepath, root)
        if key is not None:
            names = (str(item.get("albumartist") or ""), str(item.get("album") or ""))
            folders[key] = names
    return folders


async def _follow_folders(
    batch: AuditBatch,
    applied: Sequence[PlanItemOut],
    *,
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    root: Path,
) -> None:
    """Move the annotation of each album folder the edit left without a track."""
    moves = [
        (row, new_key)
        for old_key, new_key in _folder_moves(applied, root).items()
        if (row := await load_row(sessions, "album", old_key)) is not None
    ]
    if not moves:
        return
    folders = await library.run(lambda lib: _folders(lib, root))
    for row, new_key in moves:
        if row["album_key"] in folders:
            continue
        if await load_row(sessions, "album", new_key) is not None:
            continue
        albumartist, album = folders[new_key]
        await change_row(
            batch,
            sessions=sessions,
            kind="album",
            before=row,
            after={
                **row,
                "album_key": new_key,
                "albumartist": albumartist,
                "album": album,
            },
        )


async def follow_renames(
    batch: AuditBatch,
    applied: Sequence[PlanItemOut],
    *,
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    settings: Settings,
) -> None:
    """Move the annotation of each artist name or album folder the edit emptied."""
    moves = [
        (row, *next(iter(targets.items())))
        for old_key, targets in _renames(applied).items()
        if len(targets) == 1
        and (row := await load_row(sessions, "artist", old_key)) is not None
    ]
    # Reading every track is slow; most edits rename no annotated artist.
    carried = await library.run(_carried) if moves else set[str]()
    for row, new_key, new_name in moves:
        if row["key"] in carried:
            continue
        if await load_row(sessions, "artist", new_key) is not None:
            continue
        await change_row(
            batch,
            sessions=sessions,
            kind="artist",
            before=row,
            after={**row, "key": new_key, "display_name": new_name},
        )
    root = settings.library_root.expanduser().resolve()
    await _follow_folders(batch, applied, sessions=sessions, library=library, root=root)

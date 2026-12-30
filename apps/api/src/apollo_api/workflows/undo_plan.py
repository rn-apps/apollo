"""The undo preview: which of a batch's entries can still be reversed, and why not."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import Any, Final, cast

from beets.library import Library
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.index.actor import LibraryActor
from apollo_api.index.dto import track_out
from apollo_api.media.artwork import describe_artwork, read_artwork
from apollo_api.platform.models import AuditEntry, AuditOp, AuditState
from apollo_api.workflows import playlist_rows
from apollo_api.workflows.annotation_rows import (
    KEY_COLUMNS,
    Kind,
    Row,
    label,
    load_row,
)
from apollo_api.workflows.audit import (
    CLEANUP_UNDO_REFUSED,
    EXPORT_CHANGED,
    EXPORT_UNDO_REFUSED,
    export_unchanged,
    is_m3u8,
)
from apollo_api.workflows.inbox import read_tags
from apollo_api.workflows.plans import PlanItemOut, RefusalOut, Relocation, TargetState
from apollo_api.workflows.playlists import titles

CHANGED_SINCE: Final = "changed-since"
NOT_UNDOABLE: Final = "not-undoable"

#: Ops that, with no item id, do not act on the library (a staged file, or a cleanup).
_STAGED_OPS: Final = frozenset(
    {
        AuditOp.TAG_WRITE,
        AuditOp.FILE_REPLACE,
        AuditOp.ITEM_REMOVE,
        AuditOp.PRUNE,
        AuditOp.EMPTY_TRASH,
    }
)

#: Ops whose `path_after` is a file on disk that must still exist.
_FILE_OPS: Final = frozenset(
    {
        AuditOp.TAG_WRITE,
        AuditOp.FILE_MOVE,
        AuditOp.FILE_REPLACE,
        AuditOp.ITEM_ADD,
        AuditOp.INBOX_PROMOTE,
    }
)


@dataclass(frozen=True, slots=True)
class UndoPlan:
    """An undo preview: its items and refusals, the refused entry ids and the token states."""

    items: list[PlanItemOut]
    refusals: list[RefusalOut]
    refused: list[str]
    states: list[TargetState]
    touches_library: bool


def _staged_changed(entry: AuditEntry, path: str) -> bool:
    """Whether a staged file no longer holds the tags the entry wrote."""
    try:
        current = read_tags(Path(path))
    except Exception:  # noqa: BLE001  # beets exposes codec-specific exception classes
        return True
    return any(current.get(k) != v for k, v in (entry.tags_after or {}).items())


def _artwork_refusal(
    lib: Library, entry: AuditEntry, path: str, changed: tuple[str, str]
) -> tuple[str, str] | None:
    """Return why an artwork entry cannot be reversed, or None."""
    if (entry.tags_before or {}).get("artwork") is not None and (
        entry.backup_path is None or not Path(entry.backup_path).exists()
    ):
        return CHANGED_SINCE, "the previous artwork backup is gone"
    if entry.item_id is None:
        changed = (CHANGED_SINCE, f"{path} changed since this batch")
    elif lib.get_item(entry.item_id) is None:
        return changed
    current = read_artwork(Path(path))
    described = describe_artwork(None if current is None else current.data)
    if described != (entry.tags_after or {}).get("artwork"):
        return changed
    return None


def _refusal(
    lib: Library, entry: AuditEntry, path: str | None
) -> tuple[str, str] | None:
    """Return the refusal code and message for an entry, or None when it can be reversed."""
    op = entry.op
    if op == AuditOp.EXPORT:
        if not is_m3u8(entry):
            return NOT_UNDOABLE, EXPORT_UNDO_REFUSED
        return None if export_unchanged(entry) else (CHANGED_SINCE, EXPORT_CHANGED)
    if op in (AuditOp.PRUNE, AuditOp.EMPTY_TRASH):
        return NOT_UNDOABLE, CLEANUP_UNDO_REFUSED
    if op in _FILE_OPS and (path is None or not Path(path).exists()):
        return CHANGED_SINCE, f"{path} no longer exists"
    if op == AuditOp.ITEM_REMOVE:
        if entry.backup_path is None or not Path(entry.backup_path).exists():
            return CHANGED_SINCE, f"the trashed copy of {entry.path_before} is gone"
        if entry.path_before is not None and Path(entry.path_before).exists():
            return CHANGED_SINCE, f"{entry.path_before} exists again"
    changed = (CHANGED_SINCE, f"track {entry.item_id} changed since this batch")
    if op == AuditOp.FILE_REPLACE and entry.path_before != entry.path_after:
        assert path is not None  # a file op without a path was refused above
        before = entry.path_before
        if (
            before is not None
            and Path(before).exists()
            and not Path(before).samefile(path)
        ):
            return CHANGED_SINCE, f"{before} exists again"
        if entry.item_id is not None:
            item = lib.get_item(entry.item_id)
            if item is None or str(item.filepath) != entry.path_after:
                return changed
    if op == AuditOp.TAG_WRITE and "artwork" in (entry.tags_after or {}):
        assert path is not None  # a file op without a path was refused above
        return _artwork_refusal(lib, entry, path, changed)
    if op == AuditOp.TAG_WRITE and entry.item_id is None:
        assert path is not None  # a file op without a path was refused above
        if _staged_changed(entry, path):
            return CHANGED_SINCE, f"{path} changed since this batch"
    elif op == AuditOp.TAG_WRITE:
        item = None if entry.item_id is None else lib.get_item(entry.item_id)
        if item is None:
            return changed
        current = track_out(item).model_dump(by_alias=False)
        if any(current.get(k) != v for k, v in (entry.tags_after or {}).items()):
            return changed
    if op == AuditOp.FILE_MOVE:
        item = None if entry.item_id is None else lib.get_item(entry.item_id)
        if item is None or str(item.filepath) != entry.path_after:
            return changed
    return None


def _relocation(entry: AuditEntry) -> Relocation | None:
    """Return the file move that reversing the entry makes, if it makes one."""
    source: str | None = None
    if entry.op in (AuditOp.FILE_MOVE, AuditOp.INBOX_PROMOTE):
        source = entry.path_after
    elif entry.op in (AuditOp.ITEM_REMOVE, AuditOp.FILE_REPLACE):
        source = entry.backup_path
    if source is None or entry.path_before is None:
        return None
    return Relocation.model_validate({"from": source, "to": entry.path_before})


def _annotation_kind(entry: AuditEntry) -> Kind:
    assert entry.path_before is not None
    return cast(Kind, entry.path_before.split(":")[1])


def _annotation_label(entry: AuditEntry) -> str:
    row = entry.tags_after or entry.tags_before
    assert row is not None
    return label(_annotation_kind(entry), row)


async def _changed_annotations(
    sessions: async_sessionmaker[AsyncSession], entries: list[AuditEntry]
) -> dict[str, str]:
    """Map each annotation entry that can no longer be reversed to why, newest first."""
    state: dict[tuple[Kind, str], Row | None] = {}
    changed: dict[str, str] = {}
    for entry in entries:
        if entry.op != AuditOp.ANNOTATION_WRITE:
            continue
        kind = _annotation_kind(entry)
        column = KEY_COLUMNS[kind]
        written = entry.tags_after or entry.tags_before
        assert written is not None
        after_key = str(written[column])
        before_key = str((entry.tags_before or written)[column])
        for key in {after_key, before_key}:
            if (kind, key) not in state:
                state[kind, key] = await load_row(sessions, kind, key)
        # A rename's old key may have been annotated again since.
        taken = before_key != after_key and state[kind, before_key] is not None
        if taken or state[kind, after_key] != entry.tags_after:
            changed[entry.id] = (
                f"{_annotation_label(entry)}: annotation changed since this batch"
            )
            continue
        state[kind, after_key] = None
        if entry.tags_before is not None:
            state[kind, before_key] = entry.tags_before
    return changed


def _playlist_id(entry: AuditEntry) -> str:
    assert entry.path_before is not None
    return entry.path_before.removeprefix("playlist:")


def _playlist_item(
    lib: Library, entry: AuditEntry, current: playlist_rows.Row | None
) -> PlanItemOut:
    """Return the change that reversing a playlist write makes."""
    ids = [
        *(entry.tags_after or {}).get("ids", []),
        *(entry.tags_before or {}).get("ids", []),
    ]
    before, after = playlist_rows.diff_rows(
        titles(lib, ids), entry.tags_after, entry.tags_before
    )
    named = current or entry.tags_before
    assert named is not None
    return PlanItemOut(
        id=0, path=f"Playlist: {named['name']}", before=before, after=after
    )


def _check(
    lib: Library,
    *,
    entries: list[AuditEntry],
    annotations: Mapping[str, str],
    playlists: Mapping[str, tuple[playlist_rows.Row | None, str | None]],
) -> UndoPlan:
    """Build the plan for the entries, in the order given."""
    touches_library = any(
        e.op not in (AuditOp.ANNOTATION_WRITE, AuditOp.PLAYLIST_WRITE)
        and (e.item_id is not None or e.op not in _STAGED_OPS)
        # The exported file is beside the library, not in it.
        and not (e.op == AuditOp.EXPORT and is_m3u8(e))
        for e in entries
    )
    plan = UndoPlan([], [], [], [], touches_library)
    # Entries are newest first, so the first move seen per item is its latest.
    moved: dict[int | None, str | None] = {}
    for entry in entries:
        if entry.op == AuditOp.FILE_MOVE:
            moved.setdefault(entry.item_id, entry.path_after)
    for entry in entries:
        path = entry.path_after
        if entry.op == AuditOp.TAG_WRITE:
            path = moved.get(entry.item_id, path)
            if entry.item_id is not None and "artwork" in (entry.tags_after or {}):
                # A picture follows its track through later moves.
                item = lib.get_item(entry.item_id)
                path = path if item is None else str(item.filepath)
        mtime = -1
        if entry.op in _FILE_OPS and path is not None and Path(path).exists():
            mtime = Path(path).stat().st_mtime_ns
        plan.states.append(TargetState(entry.item_id or 0, path or "", mtime, None))
        is_annotation = entry.op == AuditOp.ANNOTATION_WRITE
        if is_annotation:
            message = annotations.get(entry.id)
            refusal = None if message is None else (CHANGED_SINCE, message)
        elif entry.op == AuditOp.PLAYLIST_WRITE:
            message = playlists[entry.id][1]
            refusal = None if message is None else (CHANGED_SINCE, message)
        else:
            refusal = _refusal(lib, entry, path)
        if refusal is not None:
            plan.refusals.append(
                RefusalOut(id=entry.item_id or 0, code=refusal[0], message=refusal[1])
            )
            plan.refused.append(entry.id)
            continue
        if is_annotation:
            plan.items.append(
                PlanItemOut(
                    id=0,
                    path=_annotation_label(entry),
                    before=dict(entry.tags_after or {}),
                    after=dict(entry.tags_before or {}),
                )
            )
            continue
        if entry.op == AuditOp.PLAYLIST_WRITE:
            plan.items.append(_playlist_item(lib, entry, playlists[entry.id][0]))
            continue
        before: dict[str, Any] = {}
        after: dict[str, Any] = {}
        if entry.op == AuditOp.TAG_WRITE:
            before = dict(entry.tags_after or {})
            after = dict(entry.tags_before or {})
        elif entry.op == AuditOp.ITEM_ADD:
            before, after = {"file": entry.path_after}, {"file": None}
        elif entry.op == AuditOp.EXPORT:
            before = {"file": path}
            after = {"file": "previous version" if entry.backup_path else None}
        plan.items.append(
            PlanItemOut(
                id=entry.item_id or 0,
                path=path or entry.path_before or "",
                before=before,
                after=after,
                relocation=_relocation(entry),
            )
        )
    return plan


async def plan_undo(
    batch_id: str,
    *,
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
) -> UndoPlan:
    """Check a batch's reversible entries against the present; raise `LookupError` for an unknown batch."""
    async with sessions() as session:
        known = (
            await session.execute(
                select(AuditEntry.id).where(AuditEntry.batch_id == batch_id).limit(1)
            )
        ).first()
        if known is None:
            raise LookupError(f"audit batch {batch_id} not found")
        entries = list(
            (
                await session.execute(
                    select(AuditEntry)
                    .where(
                        AuditEntry.batch_id == batch_id,
                        AuditEntry.state == AuditState.DONE,
                        AuditEntry.undone_at.is_(None),
                    )
                    .order_by(AuditEntry.created_at.desc())
                )
            ).scalars()
        )
    annotations = await _changed_annotations(sessions, entries)
    playlists: dict[str, tuple[playlist_rows.Row | None, str | None]] = {}
    for entry in entries:
        if entry.op != AuditOp.PLAYLIST_WRITE:
            continue
        pid = _playlist_id(entry)
        current = await playlist_rows.load_row(sessions, pid)
        message = await playlist_rows.undo_refusal(
            sessions,
            pid,
            before=entry.tags_before,
            after=entry.tags_after,
            current=current,
        )
        playlists[entry.id] = (current, message)
    return await library.run(
        partial(_check, entries=entries, annotations=annotations, playlists=playlists)
    )

"""The undo preview: which of a batch's entries can still be reversed, and why not."""

from __future__ import annotations

from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import Final

from beets.library import Library
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.index.actor import LibraryActor
from apollo_api.index.dto import track_out
from apollo_api.media.artwork import describe_artwork, read_artwork
from apollo_api.platform.models import AuditEntry, AuditOp, AuditState
from apollo_api.workflows.audit import EXPORT_UNDO_REFUSED
from apollo_api.workflows.inbox import read_tags
from apollo_api.workflows.plans import PlanItemOut, RefusalOut, Relocation, TargetState

CHANGED_SINCE: Final = "changed-since"
NOT_UNDOABLE: Final = "not-undoable"

#: Ops that, with no item id, act on a staged file and not on the library.
_STAGED_OPS: Final = frozenset(
    {AuditOp.TAG_WRITE, AuditOp.FILE_REPLACE, AuditOp.ITEM_REMOVE}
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
        return NOT_UNDOABLE, EXPORT_UNDO_REFUSED
    if op in _FILE_OPS and (path is None or not Path(path).exists()):
        return CHANGED_SINCE, f"{path} no longer exists"
    if op == AuditOp.ITEM_REMOVE:
        if entry.backup_path is None or not Path(entry.backup_path).exists():
            return CHANGED_SINCE, f"the trashed copy of {entry.path_before} is gone"
        if entry.path_before is not None and Path(entry.path_before).exists():
            return CHANGED_SINCE, f"{entry.path_before} exists again"
    changed = (CHANGED_SINCE, f"track {entry.item_id} changed since this batch")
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


def _check(lib: Library, *, entries: list[AuditEntry]) -> UndoPlan:
    """Build the plan for the entries, in the order given."""
    touches_library = any(
        e.item_id is not None or e.op not in _STAGED_OPS for e in entries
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
        refusal = _refusal(lib, entry, path)
        if refusal is not None:
            plan.refusals.append(
                RefusalOut(id=entry.item_id or 0, code=refusal[0], message=refusal[1])
            )
            plan.refused.append(entry.id)
            continue
        is_tag = entry.op == AuditOp.TAG_WRITE
        plan.items.append(
            PlanItemOut(
                id=entry.item_id or 0,
                path=path or entry.path_before or "",
                before=dict(entry.tags_after or {}) if is_tag else {},
                after=dict(entry.tags_before or {}) if is_tag else {},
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
    return await library.run(partial(_check, entries=entries))

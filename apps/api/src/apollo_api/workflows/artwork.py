"""Single-track artwork edits: the plan and the audited apply."""

from __future__ import annotations

import asyncio
import os
from functools import partial
from pathlib import Path

from beets.library import Library

from apollo_api.index.actor import LibraryActor
from apollo_api.index.mutations import write_item_artwork
from apollo_api.media.artwork import describe_artwork, read_artwork, write_artwork
from apollo_api.media.trash import keep
from apollo_api.platform.errors import FileMissingError
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import Settings
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.inbox_edit import InboxChange
from apollo_api.workflows.plans import PlanItemOut, TagValue, TargetState


def _current(path: Path) -> bytes | None:
    artwork = read_artwork(path)
    return None if artwork is None else artwork.data


def _with_url(tags: dict[str, TagValue], url: str | None) -> dict[str, TagValue]:
    return tags if url is None else {**tags, "artwork_url": url}


async def _keep_current(path: Path, batch_id: str, *, trash: Path) -> str | None:
    """Back up the file's picture, if it has one, and return where it went."""
    current = await asyncio.to_thread(_current, path)
    if current is None:
        return None
    return str(await asyncio.to_thread(keep, current, batch_id, path.stem, trash=trash))


def plan_item_artwork(
    lib: Library, item_id: int, data: bytes | None, url: str | None = None
) -> tuple[PlanItemOut | None, TargetState]:
    """Plan an artwork change on the actor; raise `LookupError` for an unknown id."""
    item = lib.get_item(item_id)
    if item is None:
        raise LookupError(f"track {item_id} not found")
    path = str(item.filepath)
    try:
        mtime_ns = os.stat(path).st_mtime_ns
    except FileNotFoundError as exc:
        raise FileMissingError("track {} has no file on disk", item_id) from exc
    state = TargetState(item_id, path, mtime_ns, None)
    current = _current(Path(path))
    if current == data:
        return None, state
    plan_item = PlanItemOut(
        id=item_id,
        path=path,
        before={"artwork": describe_artwork(current)},
        after=_with_url({"artwork": describe_artwork(data)}, url),
    )
    return plan_item, state


async def apply_item_artwork(
    batch: AuditBatch,
    item: PlanItemOut,
    data: bytes | None,
    *,
    url: str | None,
    library: LibraryActor,
    settings: Settings,
) -> str | None:
    """Keep the current picture, then write the new one; return the step's error."""
    path = Path(item.path)
    backup = await _keep_current(path, batch.id, trash=settings.trash_path)
    async with batch.step(
        AuditOp.TAG_WRITE,
        item_id=item.id,
        path_before=item.path,
        path_after=item.path,
        tags_before=item.before,
        tags_after=_with_url(item.after, url),
        backup_path=backup,
    ) as step:
        await library.run(partial(write_item_artwork, item_id=item.id, data=data))
    return step.error


async def apply_inbox_artwork(
    batch: AuditBatch,
    change: InboxChange,
    data: bytes | None,
    *,
    settings: Settings,
) -> str | None:
    """Keep a staged file's picture, then write the new one; return the step's error."""
    item = change.item
    if item is None:
        return None
    path = str(change.path)
    backup = await _keep_current(change.path, batch.id, trash=settings.trash_path)
    async with batch.step(
        AuditOp.TAG_WRITE,
        path_before=path,
        path_after=path,
        tags_before=item.before,
        tags_after=item.after,
        backup_path=backup,
    ) as step:
        await asyncio.to_thread(write_artwork, change.path, data)
    return step.error

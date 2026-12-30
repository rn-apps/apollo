"""Edit and clean staged files: the bodies, the plans and the audited write."""

from __future__ import annotations

import asyncio
import os
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from pydantic import Field
from rn_forge.web import DomainConflict, NotFound, WireModel

from apollo_api.index.fields import FIELD_DESCRIPTORS
from apollo_api.index.mutations import write_file_tags
from apollo_api.media.artwork import describe_artwork, read_artwork
from apollo_api.media.clean import inspect_tags
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import Settings
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.bulk_edit import Operation, apply_operations
from apollo_api.workflows.clean_tags import clean_changes, clean_file
from apollo_api.workflows.inbox import InboxDetailOut, InboxFiles
from apollo_api.workflows.plans import TagValue, TargetState

#: The fields a file holds: `mood` is only a column in the index.
STAGED_FIELDS: Final = tuple(d for d in FIELD_DESCRIPTORS if d.name != "mood")


class InboxEditIn(WireModel):
    """A tag edit of one staged file; a dry run unless `dry_run` is false."""

    path: str
    changes: dict[str, TagValue]
    dry_run: bool = True
    plan_token: str | None = None


class InboxCleanIn(WireModel):
    """A clean of one staged file's native tags; a dry run unless `dry_run` is false."""

    path: str
    dry_run: bool = True
    plan_token: str | None = None


class InboxScope(WireModel):
    """A selection of staged files by inbox path."""

    paths: list[str] = Field(min_length=1, max_length=1000)


class InboxBulkEditIn(InboxScope):
    """Tag operations over staged files; a dry run unless `dry_run` is false."""

    operations: list[Operation] = Field(min_length=1, max_length=50)
    dry_run: bool = True
    plan_token: str | None = None


class InboxPlanItemOut(WireModel):
    """One staged file's change: only the changed tags, before and after."""

    target: str
    path: str
    before: dict[str, TagValue]
    after: dict[str, TagValue]


class InboxRefusalOut(WireModel):
    """A staged file the plan will not touch, and why."""

    target: str
    code: str
    message: str


class InboxPlanOut(WireModel):
    """A dry run's exact plan over staged files."""

    items: list[InboxPlanItemOut]
    refusals: list[InboxRefusalOut]
    affected: int
    truncated: bool
    plan_token: str


class InboxApplyOut(WireModel):
    """What an apply did: its audit batch and the file as now read."""

    batch_id: str
    file: InboxDetailOut


class InboxFailureOut(WireModel):
    """A staged file a bulk edit did not change, and why."""

    path: str
    reason: str


class InboxBulkApplyOut(WireModel):
    """What a bulk apply did: its audit batch, the count changed and the failures."""

    batch_id: str
    changed: int
    failed: list[InboxFailureOut]


@dataclass(frozen=True, slots=True)
class InboxChange:
    """A staged file's plan: its item (None when empty), absolute path and state."""

    item: InboxPlanItemOut | None
    path: Path
    state: TargetState


@dataclass(frozen=True, slots=True)
class InboxBulkPlan:
    """The changes of the files that would change, and the refused files."""

    changes: list[InboxChange]
    refusals: list[InboxRefusalOut]


def _unreadable(path: str) -> str:
    """Return why the file at `path` is refused."""
    return f"inbox file {path} cannot be read"


def scope_files(inbox: InboxFiles, paths: Sequence[str]) -> list[InboxDetailOut]:
    """Return the paths' staged files, each once; unknown paths are dropped."""
    files: dict[str, InboxDetailOut] = {}
    for path in paths:
        try:
            file = inbox.get(path)
        except NotFound:
            continue
        files.setdefault(file.path, file)
    return list(files.values())


def _open(inbox: InboxFiles, path: str) -> tuple[InboxDetailOut, Path, TargetState]:
    """Return the readable staged file at `path`, its absolute path and its state."""
    file = inbox.get(path)
    if file.error is not None:
        raise DomainConflict("inbox file {} cannot be read", path)
    absolute = inbox.resolve(path)
    state = TargetState(0, file.path, os.stat(absolute).st_mtime_ns, None)
    return file, absolute, state


def _item(
    file: InboxDetailOut,
    before: dict[str, TagValue],
    after: dict[str, TagValue],
) -> InboxPlanItemOut | None:
    """Return the plan item for a change, or None when nothing would change."""
    if not after:
        return None
    return InboxPlanItemOut(
        target=f"inbox:{file.path}", path=file.path, before=before, after=after
    )


def _as_read(value: TagValue) -> TagValue:
    """Return a new value in the form it would be read back from the file."""
    if isinstance(value, list):
        return [entry.strip() for entry in value if entry.strip()]
    if isinstance(value, bool):
        return value
    return value or None


def plan_inbox_edit(
    inbox: InboxFiles, path: str, changes: Mapping[str, TagValue]
) -> InboxChange:
    """Plan a tag edit of one staged file, keeping the values that differ."""
    file, absolute, state = _open(inbox, path)
    current = file.model_dump(by_alias=False)
    wanted = {k: _as_read(v) for k, v in changes.items()}
    after = {k: v for k, v in wanted.items() if v != current.get(k)}
    before = {k: current.get(k) for k in after}
    return InboxChange(_item(file, before, after), absolute, state)


def plan_inbox_bulk_edit(
    inbox: InboxFiles, paths: Sequence[str], operations: Sequence[Operation]
) -> InboxBulkPlan:
    """Plan the valid operations over the staged files at `paths`."""
    plan = InboxBulkPlan([], [])
    for file in scope_files(inbox, paths):
        if file.error is not None:
            plan.refusals.append(
                InboxRefusalOut(
                    target=f"inbox:{file.path}",
                    code="unreadable",
                    message=_unreadable(file.path),
                )
            )
            continue
        changes = apply_operations(file.model_dump(by_alias=False), operations)
        change = plan_inbox_edit(inbox, file.path, changes)
        if change.item is not None:
            plan.changes.append(change)
    return plan


def plan_inbox_clean(inbox: InboxFiles, path: str) -> InboxChange:
    """Plan a native tag clean of one staged file."""
    file, absolute, state = _open(inbox, path)
    before, after = clean_changes(inspect_tags(absolute))
    return InboxChange(_item(file, before, after), absolute, state)


def plan_inbox_artwork(
    inbox: InboxFiles, path: str, data: bytes | None, url: str | None
) -> InboxChange:
    """Plan a picture change of one staged file; `data` of None removes it."""
    file, absolute, state = _open(inbox, path)
    artwork = read_artwork(absolute)
    current = None if artwork is None else artwork.data
    before: dict[str, TagValue] = {"artwork": describe_artwork(current)}
    after: dict[str, TagValue] = {}
    if current != data:
        after["artwork"] = describe_artwork(data)
        if url:
            after["artwork_url"] = url
    return InboxChange(_item(file, before, after), absolute, state)


async def apply_change(
    batch: AuditBatch, op: AuditOp, change: InboxChange, *, settings: Settings
) -> str | None:
    """Audit and write one change (`TAG_WRITE` or `FILE_REPLACE`); return why it failed."""
    item = change.item
    if item is None:
        return None
    path = str(change.path)
    async with batch.step(
        op,
        path_before=path,
        path_after=path,
        tags_before=item.before,
        tags_after=item.after,
    ) as step:
        if op == AuditOp.TAG_WRITE:
            await asyncio.to_thread(write_file_tags, change.path, item.after)
        else:
            await asyncio.to_thread(
                clean_file,
                change.path,
                batch_id=batch.id,
                step=step,
                root=settings.inbox_path,
                trash=settings.trash_path,
            )
    return step.error

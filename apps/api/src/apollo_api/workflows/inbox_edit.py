"""Edit and clean one staged file: the bodies, the plans and the audited write."""

from __future__ import annotations

import asyncio
import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from rn_forge.web import DomainConflict, WireModel

from apollo_api.index.fields import FIELD_DESCRIPTORS
from apollo_api.index.mutations import write_file_tags
from apollo_api.media.clean import inspect_tags
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import Settings
from apollo_api.workflows.audit import AuditBatch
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


@dataclass(frozen=True, slots=True)
class InboxChange:
    """A staged file's plan: its item (None when empty), absolute path and state."""

    item: InboxPlanItemOut | None
    path: Path
    state: TargetState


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


def plan_inbox_clean(inbox: InboxFiles, path: str) -> InboxChange:
    """Plan a native tag clean of one staged file."""
    file, absolute, state = _open(inbox, path)
    before, after = clean_changes(inspect_tags(absolute))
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

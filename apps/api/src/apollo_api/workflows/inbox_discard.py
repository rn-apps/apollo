"""Discard staged files: the plan and the audited move to trash (S8.1.4)."""

from __future__ import annotations

import asyncio
import os
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from rn_forge.commons.fs.paths import PathUtils
from rn_forge.web import ValidationFailed

from apollo_api.media.trash import put
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import Settings
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.inbox import InboxFiles
from apollo_api.workflows.inbox_edit import (
    InboxFailureOut,
    InboxPlanItemOut,
    InboxScope,
    scope_files,
)
from apollo_api.workflows.plans import TargetState


class InboxDiscardIn(InboxScope):
    """Staged files to move to trash; a dry run unless `dry_run` is false."""

    dry_run: bool = True
    plan_token: str | None = None


@dataclass(frozen=True, slots=True)
class Discard:
    """One staged file to discard: its item, absolute path and state."""

    item: InboxPlanItemOut
    path: Path
    state: TargetState


def plan_inbox_discard(inbox: InboxFiles, paths: Sequence[str]) -> list[Discard]:
    """Plan the discard of the files at `paths`; raise when none is left."""
    plan: list[Discard] = []
    for file in scope_files(inbox, paths):
        absolute = inbox.resolve(file.path)
        item = InboxPlanItemOut(
            target=f"inbox:{file.path}", path=file.path, before={}, after={}
        )
        state = TargetState(0, file.path, os.stat(absolute).st_mtime_ns, None)
        plan.append(Discard(item, absolute, state))
    if not plan:
        raise ValidationFailed("no file is left to discard")
    return plan


async def apply_discard(
    batch: AuditBatch, plan: Sequence[Discard], *, settings: Settings
) -> list[InboxFailureOut]:
    """Move each file to the batch's trash, prune emptied folders; return the failures."""
    failed: list[InboxFailureOut] = []
    for discard in plan:
        async with batch.step(
            AuditOp.ITEM_REMOVE, path_before=str(discard.path)
        ) as step:
            trashed = await asyncio.to_thread(
                put,
                discard.path,
                batch.id,
                root=settings.inbox_path,
                trash=settings.trash_path,
            )
            step.updates["backup_path"] = str(trashed)
        if step.error is not None:
            failed.append(InboxFailureOut(path=discard.item.path, reason=step.error))
            continue
        await asyncio.to_thread(
            PathUtils.prune_empty_parents, discard.path.parent, settings.inbox_path
        )
    return failed

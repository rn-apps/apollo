"""Clean one track's native tags: the body, the plan and the apply act."""

from __future__ import annotations

import os
import shutil
from dataclasses import dataclass
from pathlib import Path

from beets.library import Library
from rn_forge.web import WireModel

from apollo_api.index.mutations import reread_item
from apollo_api.media.clean import CleanReport, clean, inspect_tags
from apollo_api.media.trash import trash_path_for
from apollo_api.platform.errors import FileMissingError
from apollo_api.platform.settings import Settings
from apollo_api.workflows.audit import AuditStep
from apollo_api.workflows.plans import PlanItemOut, TagValue, TargetState


class CleanTagsIn(WireModel):
    """A clean of one track's native tags; a dry run unless `dry_run` is false."""

    dry_run: bool = True
    plan_token: str | None = None


@dataclass(frozen=True, slots=True)
class CleanPlan:
    """A clean's plan: its item (None when the file is clean) and file state."""

    item: PlanItemOut | None
    state: TargetState


def clean_changes(
    report: CleanReport,
) -> tuple[dict[str, TagValue], dict[str, TagValue]]:
    """Return the report as before and after values by native key."""
    before: dict[str, TagValue] = {}
    after: dict[str, TagValue] = {}
    for key, value in report.unknown_frames.items():
        before[key], after[key] = value, None
    for key, values in report.multi_valued.items():
        before[key], after[key] = values, values[0]
    if report.has_id3v1:
        before["ID3v1"], after["ID3v1"] = "present", None
    for key, value in report.migrated.items():
        before[key], after[key] = None, value
    return before, after


def plan_clean(lib: Library, item_id: int) -> CleanPlan:
    """Plan a clean on the actor; raise `LookupError` for an unknown id."""
    item = lib.get_item(item_id)
    if item is None:
        raise LookupError(f"track {item_id} not found")
    path = str(item.filepath)
    try:
        mtime_ns = os.stat(path).st_mtime_ns
    except FileNotFoundError as exc:
        raise FileMissingError("track {} has no file on disk", item_id) from exc
    before, after = clean_changes(inspect_tags(Path(path)))
    plan_item = (
        PlanItemOut(id=item_id, path=path, before=before, after=after)
        if after
        else None
    )
    return CleanPlan(plan_item, TargetState(item_id, path, mtime_ns, None))


def clean_file(
    path: Path, *, batch_id: str, step: AuditStep, root: Path, trash: Path
) -> None:
    """Back the file up to the batch's trash, then clean it."""
    backup = trash_path_for(path, batch_id, root=root, trash=trash)
    backup.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(path, backup)
    step.updates["backup_path"] = str(backup)
    clean(path)


def apply_clean(
    lib: Library,
    item_id: int,
    path: Path,
    *,
    batch_id: str,
    step: AuditStep,
    settings: Settings,
) -> None:
    """Back the file up to the batch's trash, clean it and re-read it, on the actor."""
    clean_file(
        path,
        batch_id=batch_id,
        step=step,
        root=settings.library_root,
        trash=settings.trash_path,
    )
    reread_item(lib, item_id)

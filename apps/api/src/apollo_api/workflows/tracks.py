"""Single-track tag edits: the body, its validation and the plan."""

from __future__ import annotations

import os
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from beets.library import Item, Library
from rn_forge.web import WireModel, field_error

from apollo_api.index.dto import TrackOut, track_out
from apollo_api.index.fields import FIELD_DESCRIPTORS, FieldDescriptor
from apollo_api.index.scan import multidisc
from apollo_api.platform.errors import FileMissingError
from apollo_api.workflows.plans import (
    PlanItemOut,
    RefusalOut,
    Relocation,
    TagValue,
    TargetState,
)

_PATH_FIELDS = frozenset(d.name for d in FIELD_DESCRIPTORS if d.affects_path)


class TrackPatch(WireModel):
    """A tag edit of one track; a dry run unless `dry_run` is false."""

    changes: dict[str, TagValue]
    dry_run: bool = True
    plan_token: str | None = None


class ApplyOut(WireModel):
    """What an apply did: its audit batch and the track as now indexed."""

    batch_id: str
    track: TrackOut


@dataclass(frozen=True, slots=True)
class TrackPlan:
    """A track edit's plan: its item (None when empty), file state, track and refusal."""

    item: PlanItemOut | None
    state: TargetState
    track: TrackOut
    refusal: RefusalOut | None


def fits(kind: str, value: Any) -> bool:
    """Return whether a wire value fits a field kind."""
    match kind:
        case "text":
            return value is None or isinstance(value, str)
        case "integer":
            return value is None or (
                isinstance(value, int) and not isinstance(value, bool)
            )
        case "boolean":
            return isinstance(value, bool)
        case _:
            return isinstance(value, list) and all(
                isinstance(v, str)
                for v in value  # pyright: ignore[reportUnknownVariableType]
            )


EXPECTED = {
    "text": "text",
    "integer": "an integer",
    "boolean": "true or false",
    "list": "a list of strings",
}


def validate_changes(
    changes: Mapping[str, Any],
    descriptors: Sequence[FieldDescriptor] = FIELD_DESCRIPTORS,
) -> list[dict[str, str]]:
    """Return one pointer error per change that is not an editable, well-typed field."""
    by_name = {d.name: d for d in descriptors}
    errors: list[dict[str, str]] = []
    for key, value in changes.items():
        descriptor = by_name.get(key)
        if descriptor is None:
            message = "is not an editable field"
        elif descriptor.read_only:
            message = "is read-only"
        elif not fits(descriptor.kind, value):
            message = f"must be {EXPECTED[descriptor.kind]}"
        else:
            continue
        errors.append(field_error(("changes", key), message))
    return errors


def _destination(item: Any, changes: Mapping[str, Any]) -> Path:
    """Return where beets would file the item with the changes applied."""
    copy = item.copy()
    for key, value in changes.items():
        copy[key] = value
    if "disc" in changes:
        copy["apollo_multidisc"] = multidisc(copy)
    return Path(os.fsdecode(copy.destination()))


def plan_track_edit(
    lib: Library, item_id: int, changes: Mapping[str, Any]
) -> TrackPlan:
    """Plan a tag edit on the actor; raise `LookupError` for an unknown id."""
    item = lib.get_item(item_id)
    if item is None:
        raise LookupError(f"track {item_id} not found")
    return plan_item_edit(item, changes)


def plan_item_edit(item: Item, changes: Mapping[str, Any]) -> TrackPlan:
    """Plan a tag edit of a loaded item, on the actor."""
    item_id = item.id
    assert item_id is not None
    path = str(item.filepath)
    try:
        mtime_ns = os.stat(path).st_mtime_ns
    except FileNotFoundError as exc:
        raise FileMissingError("track {} has no file on disk", item_id) from exc
    track = track_out(item)
    current = track.model_dump(by_alias=False)
    kept = {k: v for k, v in changes.items() if v != current.get(k)}
    destination: str | None = None
    relocation: Relocation | None = None
    refusal: RefusalOut | None = None
    if _PATH_FIELDS & kept.keys():
        target = _destination(item, kept)
        if str(target) != path:
            destination = str(target)
            if not target.exists():
                relocation = Relocation.model_validate(
                    {"from": path, "to": destination}
                )
            elif not target.samefile(path):
                refusal = RefusalOut(
                    id=item_id,
                    code="destination-exists",
                    message=f"{destination} already exists",
                )
    plan_item = (
        PlanItemOut(
            id=item_id,
            path=path,
            before={k: current.get(k) for k in kept},
            after=kept,
            relocation=relocation,
        )
        if kept and refusal is None
        else None
    )
    state = TargetState(item_id, path, mtime_ns, destination)
    return TrackPlan(plan_item, state, track, refusal)

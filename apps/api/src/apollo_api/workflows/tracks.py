"""Single-track tag edits: the body, its validation and the plan."""

from __future__ import annotations

import os
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from beets.library import Library
from rn_forge.web import WireModel, field_error

from apollo_api.index.dto import TrackOut, track_out
from apollo_api.index.fields import FIELD_DESCRIPTORS, FieldDescriptor
from apollo_api.platform.errors import FileMissingError
from apollo_api.workflows.plans import PlanItemOut, TagValue, TargetState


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
    """A track edit's plan: its item (None when empty), file state and track."""

    item: PlanItemOut | None
    state: TargetState
    track: TrackOut


def _fits(kind: str, value: Any) -> bool:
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


_EXPECTED = {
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
        elif not _fits(descriptor.kind, value):
            message = f"must be {_EXPECTED[descriptor.kind]}"
        else:
            continue
        errors.append(field_error(("changes", key), message))
    return errors


def plan_track_edit(
    lib: Library, item_id: int, changes: Mapping[str, Any]
) -> TrackPlan:
    """Plan a tag edit on the actor; raise `LookupError` for an unknown id."""
    item = lib.get_item(item_id)
    if item is None:
        raise LookupError(f"track {item_id} not found")
    path = str(item.filepath)
    try:
        mtime_ns = os.stat(path).st_mtime_ns
    except FileNotFoundError as exc:
        raise FileMissingError("track {} has no file on disk", item_id) from exc
    track = track_out(item)
    current = track.model_dump()
    kept = {k: v for k, v in changes.items() if v != current.get(k)}
    plan_item = (
        PlanItemOut(
            id=item_id,
            path=path,
            before={k: current.get(k) for k in kept},
            after=kept,
        )
        if kept
        else None
    )
    return TrackPlan(plan_item, TargetState(item_id, path, mtime_ns, None), track)

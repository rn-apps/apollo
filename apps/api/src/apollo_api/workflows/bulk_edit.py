"""Bulk tag edits: the operations, their validation and the plan."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Annotated, Any, Literal

from beets.library import Item, Library
from pydantic import Field
from rn_forge.web import WireModel, field_error

from apollo_api.index.dto import track_out
from apollo_api.index.fields import FIELD_DESCRIPTORS
from apollo_api.platform.errors import FileMissingError
from apollo_api.validation.check import is_blank
from apollo_api.workflows.plans import (
    PlanItemOut,
    RefusalOut,
    TagValue,
    TargetState,
)
from apollo_api.workflows.scope import TrackScope
from apollo_api.workflows.tracks import EXPECTED, fits, plan_item_edit

_BY_NAME = {d.name: d for d in FIELD_DESCRIPTORS}


class SetOp(WireModel):
    """Make the field `value`; with `only_missing`, only where it is blank."""

    op: Literal["set"]
    field: str
    value: TagValue
    only_missing: bool = False


class DeleteOp(WireModel):
    """Clear the field."""

    op: Literal["delete"]
    field: str


class AppendOp(WireModel):
    """Add `value` to a list field, if absent."""

    op: Literal["append"]
    field: str
    value: str


class RemoveOp(WireModel):
    """Remove every entry equal to `value` from a list field."""

    op: Literal["remove"]
    field: str
    value: str


class ReplaceOp(WireModel):
    """Replace `find` in a text field, or in each entry of a list field."""

    op: Literal["replace"]
    field: str
    find: str
    replace: str
    regex: bool = False


type Operation = Annotated[
    SetOp | DeleteOp | AppendOp | RemoveOp | ReplaceOp, Field(discriminator="op")
]


class BulkEditIn(TrackScope):
    """A list of tag operations over a selection; a dry run unless `dry_run` is false."""

    operations: list[Operation] = Field(min_length=1, max_length=50)
    dry_run: bool = True
    plan_token: str | None = None


@dataclass(frozen=True, slots=True)
class BulkPlan:
    """Every affected track's change and file state, and the refused tracks."""

    items: list[PlanItemOut]
    states: list[TargetState]
    refusals: list[RefusalOut]


def _blank(value: TagValue) -> bool:
    if isinstance(value, str):
        return not value.strip()
    if isinstance(value, list):
        return not value or any(not entry.strip() for entry in value)
    return value is None


def _check(operation: Operation) -> tuple[str, str] | None:
    """Return the offending member of the operation and why, or None."""
    descriptor = _BY_NAME.get(operation.field)
    if descriptor is None:
        return "field", "is not an editable field"
    if descriptor.read_only:
        return "field", "is read-only"
    kind = descriptor.kind
    match operation:
        case SetOp(value=value):
            if _blank(value):
                return "value", "use delete to clear a field"
            if not fits(kind, value):
                return "value", f"must be {EXPECTED[kind]}"
        case AppendOp(value=value) | RemoveOp(value=value):
            if kind != "list":
                return "field", "must be a list field"
            if _blank(value):
                return "value", "must not be blank"
        case ReplaceOp(find=find, replace=replace, regex=regex):
            if kind not in ("text", "list"):
                return "field", "must be a text or list field"
            if not find:
                return "find", "must not be empty"
            if regex:
                try:
                    pattern = re.compile(find)
                except re.error as exc:
                    return "find", f"is not a regular expression: {exc}"
                try:
                    # The template is parsed even when nothing matches.
                    pattern.sub(replace, "")
                except (re.error, IndexError) as exc:
                    return "replace", f"is not a replacement template: {exc}"
        case DeleteOp():
            pass
    return None


def validate_operations(operations: Sequence[Operation]) -> list[dict[str, str]]:
    """Return one pointer error per operation that cannot be applied."""
    errors: list[dict[str, str]] = []
    for index, operation in enumerate(operations):
        problem = _check(operation)
        if problem:
            member, message = problem
            errors.append(field_error(("operations", index, member), message))
    return errors


def _replace(value: TagValue, operation: ReplaceOp) -> TagValue:
    pattern = re.compile(operation.find) if operation.regex else None

    def sub(text: str) -> str:
        if pattern:
            return pattern.sub(operation.replace, text)
        return text.replace(operation.find, operation.replace)

    if isinstance(value, list):
        return [new for entry in value if (new := sub(entry))]
    # A null text stays null, and a text emptied becomes null.
    return (sub(value) or None) if isinstance(value, str) else None


def _apply(value: Any, operation: Operation) -> TagValue:
    match operation:
        case SetOp():
            if operation.only_missing and not is_blank(value):
                return value
            return operation.value
        case DeleteOp():
            kind = _BY_NAME[operation.field].kind
            if kind == "list":
                return []
            return False if kind == "boolean" else None
        case AppendOp():
            return value if operation.value in value else [*value, operation.value]
        case RemoveOp():
            return [entry for entry in value if entry != operation.value]
        case ReplaceOp():
            return _replace(value, operation)


def apply_operations(
    current: Mapping[str, Any], operations: Sequence[Operation]
) -> dict[str, TagValue]:
    """Return the fields the valid operations change, with their final values."""
    values = dict(current)
    for operation in operations:
        values[operation.field] = _apply(values[operation.field], operation)
    return {k: v for k, v in values.items() if v != current[k]}


def plan_bulk_edit(
    lib: Library, items: Iterable[Item], operations: Sequence[Operation]
) -> BulkPlan:
    """Plan the operations over the items, on the actor."""
    return plan_item_changes(
        (
            item,
            apply_operations(track_out(item).model_dump(by_alias=False), operations),
        )
        for item in items
    )


def plan_item_changes(
    changes: Iterable[tuple[Item, Mapping[str, TagValue]]],
) -> BulkPlan:
    """Plan each item's own changes, on the actor."""
    plan = BulkPlan([], [], [])
    destinations: set[str] = set()
    for item, wanted in changes:
        if not wanted:
            continue
        try:
            track_plan = plan_item_edit(item, wanted)
        except FileMissingError:
            assert item.id is not None
            plan.refusals.append(
                RefusalOut(
                    id=item.id,
                    code="file-missing",
                    message=f"track {item.id} has no file on disk",
                )
            )
            continue
        if track_plan.refusal:
            plan.refusals.append(track_plan.refusal)
        if track_plan.item is None:
            continue
        if relocation := track_plan.item.relocation:
            # macOS volumes ignore case.
            key = relocation.destination.casefold()
            if key in destinations:
                plan.refusals.append(
                    RefusalOut(
                        id=track_plan.item.id,
                        code="destination-exists",
                        message="another track in this edit moves to "
                        f"{relocation.destination}",
                    )
                )
                continue
            destinations.add(key)
        plan.items.append(track_plan.item)
        plan.states.append(track_plan.state)
    return plan

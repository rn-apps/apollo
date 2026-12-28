"""Plan tokens and the plan wire models shared by every mutation route."""

from __future__ import annotations

import hashlib
from collections.abc import Iterable, Mapping
from typing import Any, NamedTuple

from pydantic import Field
from rn_forge.commons.fs.documents import JsonUtils
from rn_forge.web import WireModel

from apollo_api.platform.errors import PlanStaleError

type TagValue = str | int | bool | list[str] | None

_TRANSIENT = frozenset(
    {"dryRun", "planToken", "addToMusic", "dry_run", "plan_token", "add_to_music"}
)


class TargetState(NamedTuple):
    """One target's file state, as a plan token covers it."""

    id: int
    path: str
    mtime_ns: int
    destination: str | None


def plan_token(op: str, body: Mapping[str, Any], states: Iterable[TargetState]) -> str:
    """SHA-256 hex of the canonical JSON of the op, the body and the states in id order."""
    payload = {
        "op": op,
        "body": {k: v for k, v in body.items() if k not in _TRANSIENT},
        "states": [list(s) for s in sorted(states)],
    }
    raw = JsonUtils.serialize(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode()).hexdigest()


def require_plan_token(expected: str, given: str | None) -> None:
    """Raise `PlanStaleError` when `given` is missing or differs from `expected`."""
    if given is None or given != expected:
        raise PlanStaleError("the plan changed since its dry run; preview it again")


class Relocation(WireModel):
    """A file move a plan item would make."""

    source: str = Field(alias="from")
    destination: str = Field(alias="to")


class PlanItemOut(WireModel):
    """One target's change: only the changed fields, before and after."""

    id: int
    path: str
    before: dict[str, TagValue]
    after: dict[str, TagValue]
    relocation: Relocation | None = None


class RefusalOut(WireModel):
    """A target the plan will not touch, and why."""

    id: int
    code: str
    message: str


class PlanOut(WireModel):
    """A dry run's exact plan (ADR-0009)."""

    items: list[PlanItemOut]
    refusals: list[RefusalOut]
    affected: int
    truncated: bool
    plan_token: str

"""Which tag values a selection of tracks shares, mixes or lacks."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from rn_forge.web import WireModel

from apollo_api.index.fields import FieldDescriptor
from apollo_api.validation.check import REQUIRED_TAGS, RequiredTag, is_blank
from apollo_api.workflows.plans import TagValue


class CommonTagOut(WireModel):
    """One field over a selection; `value` is set only when `uniform`."""

    value: TagValue
    uniform: bool
    distinct_count: int
    present_count: int


class CommonTagsOut(WireModel):
    """Every editable field over a selection, keyed by descriptor name.

    `missing` counts, for each required tag, the files that lack it.
    """

    scope_count: int
    fields: dict[str, CommonTagOut]
    missing: dict[RequiredTag, int]


def _absent(value: TagValue) -> bool:
    if isinstance(value, str):
        return not value.strip()
    return value is None or value == []


def _common_tag(values: Sequence[TagValue]) -> CommonTagOut:
    present = [value for value in values if not _absent(value)]
    # Lists are unhashable and compare whole and in order, as tuples do.
    distinct = {tuple(v) if isinstance(v, list) else v for v in present}
    uniform = len(distinct) == 1 and len(present) == len(values)
    return CommonTagOut(
        value=present[0] if uniform else None,
        uniform=uniform,
        distinct_count=len(distinct),
        present_count=len(present),
    )


def common_tags(
    tracks: Sequence[Mapping[str, Any]], descriptors: Iterable[FieldDescriptor]
) -> CommonTagsOut:
    """Summarise each editable field over tracks dumped by field name."""
    return CommonTagsOut(
        scope_count=len(tracks),
        fields={
            d.name: _common_tag([track[d.name] for track in tracks])
            for d in descriptors
            if not d.read_only
        },
        missing={
            tag: sum(is_blank(track.get(tag)) for track in tracks)
            for tag in REQUIRED_TAGS
        },
    )

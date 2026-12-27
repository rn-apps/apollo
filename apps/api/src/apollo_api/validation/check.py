"""Check which required tags a file lacks and what cleaning would change (F8.3)."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any, Final, Literal, cast

from rn_forge.web import WireModel

from apollo_api.media.clean import CleanReport

RequiredTag = Literal[
    "title", "album", "albumartist", "artist", "genres", "composers", "language"
]
#: In the field order the acceptance means, which is the order `missing` is given in.
REQUIRED_TAGS: Final[tuple[RequiredTag, ...]] = (
    "title",
    "album",
    "albumartist",
    "artist",
    "genres",
    "composers",
    "language",
)

CheckState = Literal["ready", "needs-tags", "unreadable"]


class CheckOut(WireModel):
    """Whether a file is ready to promote, and what stands in the way."""

    state: CheckState
    missing: list[RequiredTag]
    leftovers: list[str]


def _is_blank(value: Any) -> bool:
    """Whether a tag value holds no text."""
    if isinstance(value, list):
        return all(_is_blank(entry) for entry in cast("list[Any]", value))
    return value is None or (isinstance(value, str) and not value.strip())


def check_tags(values: Mapping[str, Any], leftovers: Iterable[str]) -> CheckOut:
    """Say which required tags `values` lacks; leftovers never change the state."""
    missing: list[RequiredTag] = [
        tag for tag in REQUIRED_TAGS if _is_blank(values.get(tag))
    ]
    return CheckOut(
        state="needs-tags" if missing else "ready",
        missing=missing,
        leftovers=list(leftovers),
    )


def unreadable() -> CheckOut:
    """Return the check of a file whose tags cannot be read."""
    return CheckOut(state="unreadable", missing=[], leftovers=[])


def leftover_keys(report: CleanReport) -> list[str]:
    """Return the native tag keys that cleaning would change."""
    keys = sorted([*report.unknown_frames, *report.multi_valued])
    return [*keys, "ID3v1"] if report.has_id3v1 else keys

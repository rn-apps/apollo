"""Counted values of one field and the tracks that carry each (ADR-0006)."""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass
from functools import partial
from typing import Any, Final, cast

from beets.library import Library
from rn_forge.web import WireModel

from apollo_api.index.albums import AlbumIndex
from apollo_api.index.annotations import annotation_key
from apollo_api.index.dto import read_values
from apollo_api.index.snapshot import Snapshot

FACET_FIELDS: Final = (
    "albumartist",
    "artist",
    "contributors",
    "genres",
    "composers",
    "lyricists",
    "album",
    "labels",
    "language",
    "mood",
    "grouping",
)

_LIST_FIELDS: Final = frozenset({"genres", "composers", "lyricists", "labels"})

_ARTIST_SPLIT: Final = re.compile(
    r",|(?<!\w)(?:feat\.|ft\.|featuring)(?!\w)", re.IGNORECASE
)


class FacetValue(WireModel):
    """One value of a facet field and the number of tracks carrying it."""

    value: str
    count: int


class FacetOut(WireModel):
    """The counted values of one facet field."""

    field: str
    values: list[FacetValue]
    truncated: bool
    total: int


class FacetSummaryOut(WireModel):
    """What carries one value of a facet field: tracks, albums and length."""

    field: str
    value: str
    track_count: int
    album_count: int
    total_length: float


#: Keys of the names that are one artist however they read.
_no_split: frozenset[str] = frozenset()


def configure_no_split(names: Iterable[str]) -> None:
    """Replace the names `split_artists` keeps whole."""
    global _no_split
    _no_split = frozenset(annotation_key(name) for name in names)


def split_artists(text: str | None) -> list[str]:
    """Split an artist credit into names on commas and feat./ft./featuring."""
    if not text:
        return []
    if annotation_key(text) in _no_split:
        return [text.strip()]
    return [name for part in _ARTIST_SPLIT.split(text) if (name := part.strip())]


def _distinct(values: list[str]) -> list[str]:
    """Drop blanks and repeats, keeping first-seen order."""
    return list(dict.fromkeys(v for v in values if v))


def _scalar(item: Any, field: str) -> list[str]:
    value = item.get(field)
    return [] if value is None or not str(value).strip() else [str(value).strip()]


def facet_values(item: Any, field: str) -> list[str]:
    """Return a track's distinct values for `field`, in first-seen order."""
    if field in _LIST_FIELDS:
        return _distinct([v.strip() for v in read_values(item, field)])
    if field == "artist":
        return _distinct(split_artists(item.get("artist")))
    if field == "contributors":
        return _distinct(
            [
                *split_artists(item.get("artist")),
                *_scalar(item, "albumartist"),
                *facet_values(item, "composers"),
                *facet_values(item, "lyricists"),
            ]
        )
    return _scalar(item, field)


@dataclass(frozen=True, slots=True)
class FacetIndex:
    """One field's values in rank order and the item ids carrying each."""

    ranked: tuple[FacetValue, ...]
    members: dict[str, tuple[int, ...]]


def build_facet(field: str, lib: Library) -> FacetIndex:
    """Count one field across the library; runs on the actor."""
    members: dict[str, list[int]] = {}
    for item in lib.items():
        for value in facet_values(item, field):
            members.setdefault(value, []).append(cast("int", item.id))
    ranked = sorted(members, key=lambda v: (-len(members[v]), v.casefold(), v))
    return FacetIndex(
        ranked=tuple(FacetValue(value=v, count=len(members[v])) for v in ranked),
        members={v: tuple(ids) for v, ids in members.items()},
    )


FACETS: Final = {
    f: Snapshot(partial(build_facet, f), name=f"facet:{f}") for f in FACET_FIELDS
}


def build_lengths(lib: Library) -> dict[int, float]:
    """Read every track's length in seconds; runs on the actor."""
    return {
        cast("int", item.id): float(item.get("length") or 0) for item in lib.items()
    }


LENGTHS: Final = Snapshot(build_lengths, name="lengths")


def facet_summary(
    field: str,
    value: str,
    ids: tuple[int, ...],
    albums: AlbumIndex,
    lengths: dict[int, float],
) -> FacetSummaryOut:
    """Count the tracks, the albums holding any of them, and their length."""
    wanted = set(ids)
    return FacetSummaryOut(
        field=field,
        value=value,
        track_count=len(ids),
        album_count=sum(
            1 for members in albums.members.values() if not wanted.isdisjoint(members)
        ),
        total_length=sum(lengths.get(i, 0) for i in ids),
    )


def facet_out(index: FacetIndex, field: str, prefix: str, limit: int) -> FacetOut:
    """Return the values starting with `prefix`, cut at `limit`."""
    folded = prefix.casefold()
    matched = [v for v in index.ranked if v.value.casefold().startswith(folded)]
    return FacetOut(
        field=field,
        values=matched[:limit],
        truncated=len(matched) > limit,
        total=len(matched),
    )

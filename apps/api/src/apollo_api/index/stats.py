"""Library-wide totals for the dashboard, built in one pass (ADR-0006)."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from typing import Any, Final, cast

from beets.library import Library

from apollo_api.index.snapshot import Snapshot

_RECENT: Final = 6


@dataclass(frozen=True, slots=True)
class LibraryStats:
    """What the whole library adds up to."""

    tracks: int
    albums: int
    artists: int
    duration_seconds: float
    bytes: int
    formats: dict[str, int]  # most first
    avg_bitrate: int  # bits per second, over the tracks that report one
    added: tuple[float, ...]
    recent_ids: tuple[int, ...]  # newest first


def _text(item: Any, field: str) -> str:
    return str(item.get(field) or "").strip()


def build_stats(lib: Library) -> LibraryStats:
    """Total the library in one pass; runs on the actor."""
    albums: set[tuple[str, str]] = set()
    artists: set[str] = set()
    formats: Counter[str] = Counter()
    added: list[tuple[float, int]] = []
    duration = 0.0
    size = rated = bitrates = 0
    for item in lib.items():
        albumartist, album = _text(item, "albumartist"), _text(item, "album")
        if album:
            albums.add((albumartist, album))
        if artist := albumartist or _text(item, "artist"):
            artists.add(artist)
        formats[_text(item, "format").upper() or "UNKNOWN"] += 1
        duration += float(item.get("length") or 0)
        size += int(item.get("apollo_filesize") or 0)
        if bitrate := int(item.get("bitrate") or 0):
            rated += 1
            bitrates += bitrate
        added.append((float(item.get("added") or 0), cast("int", item.id)))
    added.sort(reverse=True)
    return LibraryStats(
        tracks=len(added),
        albums=len(albums),
        artists=len(artists),
        duration_seconds=duration,
        bytes=size,
        formats=dict(sorted(formats.items(), key=lambda f: (-f[1], f[0]))),
        avg_bitrate=round(bitrates / rated) if rated else 0,
        added=tuple(at for at, _ in added),
        recent_ids=tuple(item_id for _, item_id in added[:_RECENT]),
    )


STATS: Final = Snapshot(build_stats, name="stats")

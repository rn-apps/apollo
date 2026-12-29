"""Read Music.app's XML library export (ADR-0017)."""

from __future__ import annotations

import os
import plistlib
import unicodedata
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, cast
from urllib.parse import unquote, urlparse

from rn_forge.web import ValidationFailed


@dataclass(frozen=True)
class AppleTrackStat:
    """One exported track's statistics, keyed by its file's `path_key`."""

    path: str
    persistent_id: str | None
    play_count: int
    last_played: str | None
    rating: int | None
    loved: bool
    skip_count: int
    date_added: str | None


def path_key(path: str | Path) -> str:
    """Return the form of `path` under which apollo's and Music.app's files compare."""
    return unicodedata.normalize("NFC", os.path.realpath(path))


def location_path(url: str) -> str | None:
    """Return the `path_key` of a `file` URL, `None` for any other."""
    parts = urlparse(url)
    return path_key(unquote(parts.path)) if parts.scheme == "file" else None


def _iso(value: datetime | None) -> str | None:
    return None if value is None else value.isoformat()


def _stat(path: str, track: dict[str, Any]) -> AppleTrackStat:
    return AppleTrackStat(
        path=path,
        persistent_id=track.get("Persistent ID"),
        play_count=track.get("Play Count", 0),
        last_played=_iso(track.get("Play Date UTC")),
        rating=track.get("Rating"),
        loved=bool(track.get("Loved") or track.get("Album Loved")),
        skip_count=track.get("Skip Count", 0),
        date_added=_iso(track.get("Date Added")),
    )


def read_stats(xml: Path) -> list[AppleTrackStat]:
    """Read every track of the export that has a file, one per path.

    Two entries of one file keep the one played more.

    Raises:
        ValidationFailed: The file is not a readable library export.
    """
    try:
        with xml.open("rb") as handle:
            tracks = cast(dict[str, dict[str, Any]], plistlib.load(handle)["Tracks"])
        stats: dict[str, AppleTrackStat] = {}
        for track in tracks.values():
            path = location_path(track.get("Location", ""))
            if path is None:
                continue
            stat = _stat(path, track)
            if path not in stats or stat.play_count > stats[path].play_count:
                stats[path] = stat
    except Exception as exc:  # plistlib raises many unrelated types on a bad file
        raise ValidationFailed("{} is not a Music.app library export", xml) from exc
    return list(stats.values())

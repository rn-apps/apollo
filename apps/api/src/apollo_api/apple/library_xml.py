"""Read Music.app's XML library export (ADR-0017)."""

from __future__ import annotations

import os
import plistlib
import unicodedata
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final, cast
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


@dataclass(frozen=True)
class ApplePlaylist:
    """One user playlist of the export, its files in order by `path_key`."""

    name: str
    persistent_id: str | None
    smart: bool
    paths: tuple[str, ...]
    #: Members without a file.
    missing: int


#: Keys that mark an entry Music.app keeps for itself, or a folder.
_BUILT_IN: Final = ("Master", "Distinguished Kind", "Folder")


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


def _playlist(entry: dict[str, Any], tracks: dict[str, Any]) -> ApplePlaylist:
    members = entry.get("Playlist Items", [])
    found = [
        location_path(tracks.get(str(m["Track ID"]), {}).get("Location", ""))
        for m in members
    ]
    paths = tuple(path for path in found if path is not None)
    return ApplePlaylist(
        name=entry["Name"],
        persistent_id=entry.get("Playlist Persistent ID"),
        smart="Smart Info" in entry,
        paths=paths,
        missing=len(members) - len(paths),
    )


def _is_user_playlist(entry: dict[str, Any]) -> bool:
    return (
        not any(key in entry for key in _BUILT_IN)
        and entry.get("Visible", True)
        and bool(entry.get("Name", "").strip())
    )


def read_export(xml: Path) -> tuple[str, list[ApplePlaylist]]:
    """Read the export's date (`YYYY-MM-DD`) and the user's playlists.

    Raises:
        ValidationFailed: The file is not a readable library export.
    """
    try:
        with xml.open("rb") as handle:
            plist = cast(dict[str, Any], plistlib.load(handle))
        exported = plist.get("Date") or datetime.fromtimestamp(xml.stat().st_mtime, UTC)
        playlists = [
            _playlist(entry, plist["Tracks"])
            for entry in plist.get("Playlists", [])
            if _is_user_playlist(entry)
        ]
    except Exception as exc:  # plistlib raises many unrelated types on a bad file
        raise ValidationFailed("{} is not a Music.app library export", xml) from exc
    return f"{exported:%Y-%m-%d}", playlists


def read_playlists(xml: Path) -> list[ApplePlaylist]:
    """Read the user's playlists, without folders and Music.app's own.

    Raises:
        ValidationFailed: The file is not a readable library export.
    """
    return read_export(xml)[1]

"""Tag values read from a file's folders or its `.info.json` sidecar."""

from __future__ import annotations

import re
from collections.abc import Mapping
from pathlib import Path
from typing import Any, Final

from apollo_api.media.sidecar import read_sidecar
from apollo_api.proposals.patterns import KINDS, TagValue

_DISC: Final = re.compile(r"(?i)disc\s+(\d+)")

_LABELS: Final = {
    "singer": "artist",
    "music": "composers",
    "lyricists": "lyricists",
    "lyrics": "lyricists",
    "track": "track",
    "genre": "genres",
}


def _disc(relative: Path) -> re.Match[str] | None:
    parts = relative.parts
    return _DISC.fullmatch(parts[-2]) if len(parts) >= 5 else None


def exact_depth(relative: Path) -> bool:
    """Return whether the path has exactly the library layout's depth."""
    return len(relative.parts) == (5 if _disc(relative) else 4)


def from_path(relative: Path) -> dict[str, TagValue]:
    """Read `genre/album artist/album[/Disc n]/title`; raise `ValueError` if too shallow."""
    parts = relative.parts
    disc = _disc(relative)
    if disc:
        genre, albumartist, album = parts[-5:-2]
    elif len(parts) >= 4:
        genre, albumartist, album = parts[-4:-1]
    else:
        raise ValueError("Path is too shallow for the library layout")
    values: dict[str, TagValue] = {
        "genres": [genre],
        "albumartist": albumartist,
        "album": album,
        "title": relative.stem,
    }
    if disc:
        values["disc"] = int(disc[1])
    return values


def _typed(field: str, raw: object) -> TagValue:
    """Return `raw` as the field's kind, or `None` when it holds nothing usable."""
    text = str(raw).strip() if isinstance(raw, str | int) else ""
    if not text:
        return None
    match KINDS[field]:
        case "integer":
            return int(text) if re.fullmatch(r"[+-]?\d+", text) else None
        case "list":
            return [text]
        case _:
            return text


def _described(description: object) -> dict[str, TagValue]:
    """Read the description's `Label: value` lines, the first for a field winning."""
    values: dict[str, TagValue] = {}
    if not isinstance(description, str):
        return values
    for line in description.splitlines():
        label, _, text = line.partition(":")
        field = _LABELS.get(label.strip().casefold())
        if field and (value := _typed(field, text)) is not None:
            values.setdefault(field, value)
    return values


def _mapped(info: Mapping[str, Any]) -> dict[str, object]:
    upload_date = info.get("upload_date")
    return {
        "album": info.get("album"),
        "artist": info.get("artist") or info.get("creator") or info.get("uploader"),
        "title": info.get("track") or info.get("title"),
        "year": info.get("release_year")
        or (upload_date[:4] if isinstance(upload_date, str) else None),
        "genres": info.get("genre"),
        "track": info.get("playlist_index") or info.get("track_number"),
    }


def from_infojson(audio: Path) -> dict[str, TagValue]:
    """Read tag values from the sidecar of `audio`; raise `ValueError` without one."""
    info = read_sidecar(audio)
    if not info:
        raise ValueError("No .info.json sidecar found")
    values = {
        field: value
        for field, raw in _mapped(info).items()
        if (value := _typed(field, raw)) is not None
    }
    return values | _described(info.get("description"))

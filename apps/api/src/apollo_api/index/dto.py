"""Convert permissive beets models into the stable track wire model."""

from __future__ import annotations

from pathlib import Path
from typing import Any, cast

from beets.util import displayable_path
from pydantic import Field
from rn_forge.web import WireModel


class TrackOut(WireModel):
    """Stable track projection combining beets fields and Apollo diagnostics.

    **Building one performs no filesystem syscalls and opens no files.** Every
    field is either a beets ``Item`` field or a flexible attribute maintained by
    the scan/check jobs, which already have the file open. That is what lets
    ``/tracks``, ``/albums/{id}/tracks``, a facet drill-down and ``/playlists/{id}``
    all return the identical shape: producing one costs an index lookup.

    ``filesize``, ``file_missing`` and ``has_artwork`` are filesystem-derived and
    therefore reflect **the last scan**, not this instant.
    """

    id: int
    path: str
    title: str | None = None
    album: str | None = None
    albumartist: str | None = None
    artist: str | None = None
    genres: list[str] = Field(default_factory=list)
    composers: list[str] = Field(default_factory=list)
    language: str | None = None
    lyricists: list[str] = Field(default_factory=list)
    arrangers: list[str] = Field(default_factory=list)
    remixers: list[str] = Field(default_factory=list)
    grouping: str | None = None
    mood: str | None = None
    labels: list[str] = Field(default_factory=list)
    legacy_id: str | None = None
    year: int | None = None
    track: int | None = None
    tracktotal: int | None = None
    disc: int | None = None
    disctotal: int | None = None
    comp: bool = False
    length: float | None = None
    bitrate: int | None = None
    samplerate: int | None = None
    bitdepth: int | None = None
    channels: int | None = None
    format: str | None = None
    filesize: int | None = None
    mb_trackid: str | None = None
    mb_albumid: str | None = None
    added: float | None = None
    mtime: float | None = None
    apollo_source_url: str | None = None
    apollo_hires: bool = False
    apollo_quality: str | None = None
    apollo_needs_review: bool = False
    apollo_multidisc: bool = False
    file_missing: bool = False
    #: ``None`` means "no scan has looked at this file yet", which is honestly
    #: different from ``False`` ("scanned, and it has no embedded art"). The old
    #: ``has_art`` was a constant ``False`` because it read ``artpath``, an
    #: *Album* field absent from every ``Item`` — so callers were told no track in
    #: the library had artwork. A nullable field cannot regress to that silently.
    has_artwork: bool | None = None


#: Flexible attributes carrying filesystem facts into the index, written by the
#: scan and check jobs while the file is already open. They exist so that
#: :func:`track_out` can answer ``filesize``, ``file_missing`` and ``has_artwork``
#: without a syscall — beets' ``Item`` has none of the three (verified against
#: 2.13.1: no ``filesize``, no ``artpath``, no art indicator).
PROJECTION_ATTRS = ("apollo_has_art", "apollo_filesize", "apollo_file_missing")


def _value(item: Any, field: str, default: Any = None) -> Any:
    """Read a beets field without assuming its SQLite column exists.

    Older beets databases may omit optional fixed columns. Beets maps attribute
    access to ``__getitem__`` and raises ``KeyError`` in that case, so all DTO
    reads cross this compatibility boundary.
    """

    try:
        return item.get(field, default)
    except AttributeError, KeyError, TypeError:
        return default


def _list(item: Any, field: str) -> list[str]:
    """Return a possibly absent beets multi-value field as a string list."""

    value: Any = _value(item, field, [])
    if value in (None, ""):
        return []
    return (
        list(cast("list[str]", value)) if isinstance(value, list | tuple) else [value]
    )


def read_values(item: Any, field: str) -> list[str]:
    """Read a plural storage field as non-empty display strings."""
    return [
        str(value).strip() for value in _list(item, field) if value not in (None, "")
    ]


def _flag(item: Any, field: str) -> bool | None:
    """Read a tri-state flexible attribute: ``None`` when no scan has set it."""
    value = _value(item, field)
    return None if value is None else bool(value)


def track_out(item: Any) -> TrackOut:
    """Build a JSON-safe track representation from a beets item.

    **Performs no filesystem access.** This function is called once per row of
    every list response and once per item of the album projection — 12,335 times
    for a single ``/albums`` rebuild. It used to call ``path.exists()`` twice and
    ``path.stat()`` once per track, three syscalls a row on the actor thread, and
    (in detail mode) parse the media file twice. All of that is gone: the
    filesystem-derived fields now come from flexible attributes that the scan and
    check jobs write while they already have the file open.

    Args:
        item: A beets ``Item`` owned by the library actor.

    Returns:
        A stable DTO in which absent legacy fields become ``None`` or empty lists.
    """

    path = Path(displayable_path(item.path))
    return TrackOut(
        id=item.id,
        path=str(path),
        title=_value(item, "title") or None,
        album=_value(item, "album") or None,
        albumartist=_value(item, "albumartist") or None,
        artist=_value(item, "artist") or None,
        genres=read_values(item, "genres"),
        composers=read_values(item, "composers"),
        lyricists=read_values(item, "lyricists"),
        arrangers=read_values(item, "arrangers"),
        remixers=read_values(item, "remixers"),
        language=item.get("language") or None,
        grouping=item.get("grouping") or None,
        mood=item.get("mood") or None,
        labels=_list(item, "labels"),
        legacy_id=item.get("legacy_id") or None,
        year=_value(item, "year") or None,
        track=_value(item, "track") or None,
        tracktotal=_value(item, "tracktotal") or None,
        disc=_value(item, "disc") or None,
        disctotal=_value(item, "disctotal") or None,
        comp=bool(_value(item, "comp")),
        length=_value(item, "length") or None,
        bitrate=_value(item, "bitrate") or None,
        samplerate=_value(item, "samplerate") or None,
        bitdepth=_value(item, "bitdepth") or None,
        channels=_value(item, "channels") or None,
        format=_value(item, "format") or None,
        filesize=_value(item, "apollo_filesize") or None,
        mb_trackid=_value(item, "mb_trackid") or None,
        mb_albumid=_value(item, "mb_albumid") or None,
        added=_value(item, "added") or None,
        mtime=_value(item, "mtime") or None,
        apollo_source_url=item.get("apollo_source_url") or None,
        apollo_hires=bool(item.get("apollo_hires")),
        apollo_quality=item.get("apollo_quality") or None,
        apollo_needs_review=bool(item.get("apollo_needs_review")),
        apollo_multidisc=bool(item.get("apollo_multidisc")),
        file_missing=bool(_value(item, "apollo_file_missing")),
        has_artwork=_flag(item, "apollo_has_art"),
    )

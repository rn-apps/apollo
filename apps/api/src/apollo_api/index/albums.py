"""Albums derived from the beets items: one per `(albumartist, album)` pair."""

from __future__ import annotations

import hashlib
from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

from rn_forge.web import WireModel

from apollo_api.index.annotations import album_key
from apollo_api.index.dto import TrackOut, track_out
from apollo_api.index.snapshot import Snapshot
from apollo_api.platform.settings import get_settings


class AlbumOut(WireModel):
    """One album: the tracks sharing an album artist and album."""

    id: str
    album: str
    albumartist: str | None
    genre: str | None
    year: int | None
    track_count: int
    disc_count: int
    total_length: float
    formats: list[str]
    comp: bool
    needs_review_count: int
    missing_count: int
    annotation_key: str | None = None


ALBUM_SORTS: Final = ("albumartist+", "album+", "year-", "year+", "track_count-")


def album_id(albumartist: str, album: str) -> str:
    """Return the stable id of an album: a hash of its two tags."""
    digest = hashlib.sha1(f"{albumartist}\0{album}".encode(), usedforsecurity=False)
    return digest.hexdigest()[:16]


@dataclass(frozen=True)
class AlbumIndex:
    """Every album, by id, and each album's item ids ordered by disc then track."""

    albums: tuple[AlbumOut, ...]
    by_id: dict[str, AlbumOut]
    members: dict[str, tuple[int, ...]]


def _group(items: Iterable[Any]) -> dict[tuple[str, str], list[TrackOut]]:
    groups: dict[tuple[str, str], list[TrackOut]] = {}
    for item in items:
        track = track_out(item)
        if not track.album:
            continue
        groups.setdefault((track.albumartist or "", track.album), []).append(track)
    return groups


def _library_root() -> Path:
    return get_settings().library_root.expanduser().resolve()


def _order(track: TrackOut) -> tuple[int, int, int]:
    return (track.disc or 0, track.track or 0, track.id)


def _album(
    albumartist: str, album: str, tracks: list[TrackOut], root: Path
) -> AlbumOut:
    genres = Counter(t.genres[0] for t in tracks if t.genres)
    years = Counter(t.year for t in tracks if t.year)
    return AlbumOut(
        id=album_id(albumartist, album),
        album=album,
        albumartist=albumartist or None,
        genre=min(genres, key=lambda g: (-genres[g], g.casefold(), g), default=None),
        year=min(years, key=lambda y: (-years[y], y), default=None),
        track_count=len(tracks),
        disc_count=len({t.disc or 1 for t in tracks}),
        total_length=sum(t.length or 0 for t in tracks),
        formats=sorted({t.format for t in tracks if t.format}),
        comp=any(t.comp for t in tracks),
        needs_review_count=sum(1 for t in tracks if t.apollo_needs_review),
        missing_count=sum(1 for t in tracks if t.file_missing),
        annotation_key=album_key(Path(min(tracks, key=_order).path), root),
    )


def sort_albums(albums: Iterable[AlbumOut], sort: str) -> list[AlbumOut]:
    """Order albums by one of `ALBUM_SORTS`; ties fall to artist, album, then id."""

    def tie(a: AlbumOut) -> tuple[str, str, str]:
        return ((a.albumartist or "").casefold(), a.album.casefold(), a.id)

    keys: dict[str, Callable[[AlbumOut], tuple[Any, ...]]] = {
        "albumartist+": tie,
        "album+": lambda a: (a.album.casefold(), *tie(a)),
        "year-": lambda a: (a.year is None, -(a.year or 0), *tie(a)),
        "year+": lambda a: (a.year is None, a.year or 0, *tie(a)),
        "track_count-": lambda a: (-a.track_count, *tie(a)),
    }
    return sorted(albums, key=keys[sort])


def albums_from_items(items: Iterable[Any]) -> list[AlbumOut]:
    """Group items into albums, ordered by album artist then album."""
    groups = _group(items)
    root = _library_root()
    return sort_albums(
        (_album(aa, al, tracks, root) for (aa, al), tracks in groups.items()),
        "albumartist+",
    )


def build_album_index(lib: Any) -> AlbumIndex:
    """Build the album list and members index from the whole library."""
    groups = _group(lib.items())
    root = _library_root()
    albums = sort_albums(
        (_album(aa, al, tracks, root) for (aa, al), tracks in groups.items()),
        "albumartist+",
    )
    members = {
        album_id(aa, al): tuple(t.id for t in sorted(tracks, key=_order))
        for (aa, al), tracks in groups.items()
    }
    return AlbumIndex(
        albums=tuple(albums),
        by_id={a.id: a for a in albums},
        members=members,
    )


ALBUMS: Final = Snapshot(build_album_index, name="albums")

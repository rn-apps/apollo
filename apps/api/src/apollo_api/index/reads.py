"""Read helpers run through the library actor; they return only apollo types."""

from __future__ import annotations

from typing import Final

from beets.library import Library

from apollo_api.index.dto import TrackOut, track_out
from apollo_api.index.paging import BeetsPageRequest, fetch_page
from apollo_api.index.snapshot import Snapshot


def count_items(lib: Library) -> int:
    """Return the number of indexed tracks."""
    return len(lib.items())


#: The cached track count, rebuilt on the library actor after any mutation.
TRACK_COUNT: Final = Snapshot(count_items)


def get_track(lib: Library, item_id: int) -> TrackOut | None:
    """Return one track's projection, or `None` when the id is unknown."""
    item = lib.get_item(item_id)
    return None if item is None else track_out(item)


def all_tracks(lib: Library) -> list[TrackOut]:
    """Return every indexed track's projection."""
    return [track_out(item) for item in lib.items()]


def list_tracks(lib: Library, page: BeetsPageRequest) -> tuple[list[TrackOut], int]:
    """Return one page of track projections and the unpaged total."""
    fetched = fetch_page(lib, page.query, page.sort, page.offset, page.size)
    if fetched is None:
        items = list(lib.items(" ".join(p for p in (page.query, page.sort) if p)))
        total = len(items)
        items = items[page.offset : page.offset + page.size]
    else:
        items, total = fetched
    return [track_out(item) for item in items], total

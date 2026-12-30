"""Read helpers run through the library actor; they return only apollo types."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final

from beets.dbcore.query import InvalidQueryArgumentValueError
from beets.dbcore.query import InvalidQueryError as BeetsInvalidQueryError
from beets.library import Item, Library

from apollo_api.index.dto import TrackOut, track_out
from apollo_api.index.paging import BeetsPageRequest, fetch_page
from apollo_api.index.snapshot import Snapshot
from apollo_api.platform.errors import InvalidQueryError


def count_items(lib: Library) -> int:
    """Return the number of indexed tracks."""
    return len(lib.items())


#: The cached track count, rebuilt on the library actor after any mutation.
TRACK_COUNT: Final = Snapshot(count_items, name="track_count")


def get_track(lib: Library, item_id: int) -> TrackOut | None:
    """Return one track's projection, or `None` when the id is unknown."""
    item = lib.get_item(item_id)
    return None if item is None else track_out(item)


def existing_ids(lib: Library, ids: Sequence[int]) -> set[int]:
    """Return which of the ids the library has, without building any item."""
    with lib.transaction() as tx:
        rows = tx.query("SELECT id FROM items")
    return {int(row[0]) for row in rows}.intersection(ids)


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


def query_items(lib: Library, query: str, sort: str | None = None) -> list[Item]:
    """Run a beets query, turning a parse failure into the 422 problem."""
    try:
        return list(lib.items(" ".join(p for p in (query, sort) if p)))
    except (InvalidQueryArgumentValueError, BeetsInvalidQueryError) as exc:
        raise InvalidQueryError(str(exc)) from exc


def page_members(
    lib: Library, member_ids: Sequence[int], page: BeetsPageRequest
) -> tuple[list[TrackOut], int]:
    """Return one page of the given items, filtered by `page.query`, and the total."""
    if page.sort:
        allowed = set(member_ids)
        ordered = [
            i.id for i in query_items(lib, page.query, page.sort) if i.id in allowed
        ]
    elif page.query:
        matched = {i.id for i in query_items(lib, page.query)}
        ordered = [i for i in member_ids if i in matched]
    else:
        ordered = list(member_ids)
    window = ordered[page.offset : page.offset + page.size]
    items = [lib.get_item(i) for i in window]
    return [track_out(item) for item in items if item is not None], len(ordered)

"""Fetch one page of beets items without materializing the whole library.

`beets` has no paged read. `Library.items()` runs a `SELECT` with no `LIMIT`,
returns every matching row, and builds an `Item` object per row on first
iteration. Serving a 100-row grid page therefore cost a full-library fetch --
roughly 800 ms at 12,000 tracks, spent on the single actor thread, which blocks
every other beets request queued behind it.

This module adds the missing `LIMIT`/`OFFSET`. It does **not** reimplement query
parsing or sorting: beets still parses the query string, still produces the
`WHERE` clause and its bound values, and still builds the `Item` objects. Only
the outer `SELECT` is ours.

The fast path is deliberately narrow and gives up rather than guessing:

* a **slow query** (a predicate SQLite cannot evaluate, so `clause()` returns no
  `WHERE`) must be filtered in Python over every row;
* a **slow sort** must order fully built objects;
* a query touching `Item.other_db_fields` needs beets' album join, whose
  `GROUP BY` defeats the `LIMIT` anyway;
* a query naming anything but a fixed item field (every `apollo_*` flexible
  attribute) is left to beets.

In each case `fetch_page` returns `None` and the caller falls back to beets'
own path.

Correctness is pinned by `tests/test_s1_5_3_paging.py`, which asserts this path
returns the same ids in the same order and the same total as `Library.items()`
across a matrix of queries and sorts. That test is the tripwire for a beets
upgrade changing the SQL underneath us.

The module also holds the page token (apollo's offset-in-token codec,
ADR-0020) and the route dependency that reads the page parameters.
"""

from __future__ import annotations

import base64
import binascii
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, cast

from beets import context
from beets.dbcore.db import Results
from beets.dbcore.query import InvalidQueryArgumentValueError
from beets.dbcore.query import InvalidQueryError as BeetsInvalidQueryError
from beets.dbcore.sort import NullSort
from beets.library import Item, Library, parse_query_string  # pyright: ignore[reportUnknownVariableType]
from fastapi import Query
from rn_forge.commons.fs.documents import JsonUtils
from rn_forge.web import (
    DEFAULT_PAGE_SIZE_PARAM,
    DEFAULT_PAGE_TOKEN_PARAM,
    InvalidCursor,
    clamp_page_size,
)

from apollo_api.platform.errors import InvalidQueryError


def _sql(where: str | None, order: str) -> tuple[str, str]:
    """Return the count and page statements for an un-joined item query."""
    predicate = where or "1"
    return (
        f"SELECT COUNT(*) FROM {Item._table} WHERE {predicate}",  # pyright: ignore[reportPrivateUsage]
        f"SELECT * FROM {Item._table} WHERE {predicate} ORDER BY {order} LIMIT ? OFFSET ?",  # pyright: ignore[reportPrivateUsage]
    )


def fetch_page(
    lib: Library, query: str, sort: str | None, offset: int, limit: int
) -> tuple[list[Item], int] | None:
    """Return one page of items and the unpaged total, or `None` to fall back.

    Args:
        lib: The beets `Library`, accessed on the actor thread like all others.
        query: A beets query.
        sort: Beets sort tokens such as `year-` or `artist+ title+`, or `None`.
        offset: Rows to skip.
        limit: Rows per page.

    Returns:
        `(items, total)` when the query and sort are both SQL-evaluable, name
        only fixed item fields and need no album join, otherwise `None`.

    Raises:
        InvalidQueryError: beets cannot parse the query.
    """
    query_string = " ".join(p for p in (query, sort) if p)
    # Beets scopes query parsing to the library root; path queries resolve
    # relative to it, so parsing outside this block would change their meaning.
    #
    # `Library._fetch` also converts the parser's argument error into the
    # `InvalidQueryError` every caller catches. Parsing here bypasses that
    # conversion, so it has to be repeated -- otherwise a malformed query
    # escapes as a 500 instead of the documented 422 envelope.
    try:
        with context.music_dir(lib.directory):
            parsed = cast("tuple[Any, Any]", parse_query_string(query_string, Item))
            query_obj, parsed_sort = parsed
    except (InvalidQueryArgumentValueError, BeetsInvalidQueryError) as exc:
        raise InvalidQueryError(str(exc)) from exc

    sort_obj: Any = parsed_sort
    if sort_obj is None or isinstance(sort_obj, NullSort):
        sort_obj = lib.get_default_item_sort()
    if sort_obj.is_slow():
        return None

    where, subvals = query_obj.clause()
    if where is None:
        return None
    if query_obj.field_names & Item.other_db_fields:
        return None
    if not query_obj.field_names <= set(Item._fields):  # pyright: ignore[reportPrivateUsage]
        return None

    order: str | None = sort_obj.order_clause()
    if not order:
        return None

    count_sql, page_sql = _sql(where, order)
    args = [*subvals, limit, offset]
    flex_sql = f"SELECT * FROM {Item._flex_table} WHERE entity_id IN (SELECT id FROM ({page_sql}))"  # pyright: ignore[reportPrivateUsage]
    with lib.transaction() as tx:
        total = int(tx.query(count_sql, subvals)[0][0])
        rows = tx.query(page_sql, args)
        flex_rows = tx.query(flex_sql, args)

    # Neither slow component applies on this path, so both are None: `Results`
    # builds the page's objects and nothing more.
    return list(Results(Item, rows, lib, flex_rows, None, None)), total


def encode_page_token(offset: int, query: str, sort: str | None) -> str:
    """Return the opaque token for the page starting at `offset` of this query and sort."""
    raw = JsonUtils.serialize(
        {"o": offset, "q": query, "s": sort}, separators=(",", ":")
    )
    return base64.urlsafe_b64encode(raw.encode()).rstrip(b"=").decode()


def decode_page_token(raw: str, query: str, sort: str | None) -> int:
    """Return the offset in `raw`, which must have been issued for this query and sort."""
    try:
        data: Any = JsonUtils.load(
            base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)).decode()
        )
    except (binascii.Error, ValueError) as exc:
        raise InvalidCursor("Malformed page token", error_code=400) from exc
    if not isinstance(data, dict):
        raise InvalidCursor("Malformed page token", error_code=400)
    fields = cast("dict[str, Any]", data)
    offset = fields.get("o")
    token_query = fields.get("q")
    if (
        not isinstance(offset, int)
        or isinstance(offset, bool)
        or offset < 0
        or not isinstance(token_query, str)
    ):
        raise InvalidCursor("Malformed page token", error_code=400)
    if token_query != query or fields.get("s") != sort:
        raise InvalidCursor(
            "pageToken does not match the query or sort", error_code=400
        )
    return offset


@dataclass(frozen=True, slots=True)
class BeetsPageRequest:
    """One beets list request: page size, start offset, query and sort."""

    size: int
    offset: int
    query: str
    sort: str | None


def beets_page_params(
    *, cap: int = 500, default: int = 100
) -> Callable[..., BeetsPageRequest]:
    """Return a dependency reading `pageSize`, `pageToken`, `q` and `sort`."""

    def dependency(
        page_size: int | None = Query(
            default=None,
            alias=DEFAULT_PAGE_SIZE_PARAM,
            description=f"Requested page size. Above {cap} it is clamped to {cap}.",
        ),
        page_token: str | None = Query(
            default=None,
            alias=DEFAULT_PAGE_TOKEN_PARAM,
            description="The previous page's `nextPageToken`. Absent for the first page.",
        ),
        q: str = Query(""),
        sort: str | None = Query(None),
    ) -> BeetsPageRequest:
        size = clamp_page_size(page_size, default=default, cap=cap)
        offset = decode_page_token(page_token, q, sort) if page_token is not None else 0
        return BeetsPageRequest(size=size, offset=offset, query=q, sort=sort)

    return dependency

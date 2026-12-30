"""S1.5.3: paging in beets SQL."""

from __future__ import annotations

import asyncio
import base64
import re
from collections.abc import Callable, Iterator, Sequence
from pathlib import Path
from typing import Any

import pytest
from beets.library import Library
from fastapi import Depends
from fastapi.testclient import TestClient
from rn_forge.web import PROBLEM_MEDIA_TYPE

from apollo_api.app import create_app
from apollo_api.index.actor import LibraryActor, open_library_actor
from apollo_api.index.paging import (
    BeetsPageRequest,
    beets_page_params,
    decode_page_token,
    encode_page_token,
    fetch_page,
)
from apollo_api.index.scan import scan_paths
from apollo_api.platform.errors import InvalidQueryError
from apollo_api.platform.runtime import prepare
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

_TRACKS: Sequence[TrackSpec] = (
    {"title": "t1", "artist": "A", "album": "X", "genre": "Rock", "track": 3},
    {"title": "t2", "artist": "A", "album": "X", "genre": "Rock", "track": 1},
    {"title": "t3", "artist": "A", "album": "X", "genre": "Rock", "track": 2},
    {"title": "t4", "artist": "B", "album": "Y", "genre": "Rock", "track": 2},
    {"title": "t5", "artist": "B", "album": "Y", "genre": "Jazz", "track": 1},
    {"title": "t6", "artist": "C", "album": "Z", "genre": "Jazz", "track": 4},
    {"title": "t7", "artist": "C", "album": "Z", "genre": "Jazz", "track": 2},
    {"title": "t8", "artist": "A", "album": "X", "genre": "Jazz", "track": 5},
)


@pytest.fixture
def actor(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> Iterator[LibraryActor]:
    root = fixture_library(_TRACKS)
    settings = get_settings()
    prepare(settings)
    library_actor = open_library_actor(settings)
    try:
        asyncio.run(library_actor.run(lambda lib: scan_paths(lib, root)))
        yield library_actor
    finally:
        library_actor.close()


def _join(query: str, sort: str | None) -> str:
    return " ".join(p for p in (query, sort) if p)


def test_s1_5_3_1_equivalence(actor: LibraryActor) -> None:
    def check(lib: Library) -> None:
        for query in ("", "artist:A", "album:X", "title:t"):
            for sort in (None, "title+", "artist- title+"):
                expected = [i.id for i in lib.items(_join(query, sort))]
                for offset, limit in ((0, 3), (3, 3), (6, 3), (0, 100)):
                    page = fetch_page(lib, query, sort, offset, limit)
                    assert page is not None
                    items, total = page
                    assert [i.id for i in items] == expected[offset : offset + limit]
                    assert total == len(expected)

    asyncio.run(actor.run(check))


def test_s1_5_3_2_declines_flexible(actor: LibraryActor) -> None:
    async def run() -> tuple[Any, Any]:
        return (
            await actor.run(
                lambda lib: fetch_page(lib, "apollo_multidisc:1", None, 0, 3)
            ),
            await actor.run(lambda lib: fetch_page(lib, "", "apollo_filesize+", 0, 3)),
        )

    assert asyncio.run(run()) == (None, None)


def test_s1_5_3_3_token_round_trip() -> None:
    for sort in (None, "year-"):
        for offset in (0, 100, 12345):
            token = encode_page_token(offset, "artist:A", sort)
            assert re.fullmatch(r"[A-Za-z0-9_-]+", token)
            assert decode_page_token(token, "artist:A", sort) == offset


def test_s1_11_4_1_token_bytes_stable() -> None:
    """The wire format of a page token does not change."""
    expected = (
        base64.urlsafe_b64encode(b'{"o":100,"q":"artist:A","s":"year-"}')
        .rstrip(b"=")
        .decode()
    )
    assert encode_page_token(100, "artist:A", "year-") == expected


def test_s1_5_3_4_token_rejected() -> None:
    application = create_app()
    dep = beets_page_params()

    @application.get("/t")
    def _t(req: BeetsPageRequest = Depends(dep)) -> dict[str, Any]:  # noqa: B008
        return {
            "size": req.size,
            "offset": req.offset,
            "query": req.query,
            "sort": req.sort,
        }

    client = TestClient(application)

    def rejected(params: dict[str, str]) -> None:
        response = client.get("/t", params=params)
        assert response.status_code == 400
        assert response.headers["content-type"].startswith(PROBLEM_MEDIA_TYPE)

    rejected({"pageToken": "not-a-token"})
    rejected({"pageToken": encode_page_token(5, "a", None), "q": "b"})
    rejected({"pageToken": encode_page_token(5, "", "year-")})
    ok = client.get(
        "/t",
        params={
            "pageToken": encode_page_token(5, "a", "year-"),
            "q": "a",
            "sort": "year-",
        },
    )
    assert ok.status_code == 200
    assert ok.json()["offset"] == 5
    big = client.get("/t", params={"pageSize": "10000"})
    assert big.status_code == 200
    assert big.json()["size"] == 500


def test_s1_5_3_5_invalid_query(actor: LibraryActor) -> None:
    with pytest.raises(InvalidQueryError):
        asyncio.run(actor.run(lambda lib: fetch_page(lib, "year:abc..def", None, 0, 3)))

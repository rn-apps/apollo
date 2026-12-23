"""S5.1.1: the track list and detail routes."""

from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from rn_forge.web import PROBLEM_MEDIA_TYPE

from apollo_api.app import create_app
from apollo_api.index.paging import fetch_page
from apollo_api.index.scan import scan_paths
from tests.conftest import TrackSpec

_TRACKS: list[TrackSpec] = [
    {"title": "c", "artist": "A", "album": "X", "genre": "Rock"},
    {"title": "a", "artist": "A", "album": "X", "genre": "Rock"},
    {"title": "e", "artist": "A", "album": "X", "genre": "Rock"},
    {"title": "b", "artist": "B", "album": "Y", "genre": "Rock"},
    {"title": "d", "artist": "B", "album": "Y", "genre": "Rock"},
]


def _walk(client: TestClient, **params: Any) -> tuple[list[dict[str, Any]], int]:
    """Follow `nextPageToken` to the end; return every item and the first total."""
    items: list[dict[str, Any]] = []
    total = -1
    token: str | None = None
    while True:
        query = dict(params)
        if token is not None:
            query["pageToken"] = token
        response = client.get("/v1/tracks", params=query)
        assert response.status_code == 200
        body = response.json()
        if total < 0:
            total = body["totalSize"]
        items.extend(body["items"])
        token = body["nextPageToken"]
        if token is None:
            return items, total


def test_s5_1_1_1_list_pages(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app()
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        first = client.get("/v1/tracks", params={"pageSize": 2})
        assert first.status_code == 200
        body = first.json()
        assert len(body["items"]) == 2
        assert body["nextPageToken"] is not None
        assert body["totalSize"] == 5
        items, total = _walk(client, pageSize=2)
        ids = [item["id"] for item in items]
        assert total == 5
        assert len(set(ids)) == 5
        expected = app.state.library.submit(
            lambda lib: [i.id for i in lib.items()]
        ).result()
        assert sorted(ids) == sorted(expected)


def test_s5_1_1_2_query_and_sort(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app()
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        items, total = _walk(client, q="artist:A", sort="title+", pageSize=2)
        assert total == 3
        assert [item["title"] for item in items] == ["a", "c", "e"]

        slow = "apollo_multidisc+ title+"
        items, total = _walk(client, sort=slow, pageSize=2)
        expected = app.state.library.submit(
            lambda lib: [i.id for i in lib.items(slow)]
        ).result()
        assert [item["id"] for item in items] == expected
        assert total == 5
        assert (
            app.state.library.submit(
                lambda lib: fetch_page(lib, "", slow, 0, 2)
            ).result()
            is None
        )


def test_s5_1_1_3_bad_input(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app()
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        bad = client.get("/v1/tracks", params={"q": "year:abc..def"})
        assert bad.status_code == 422
        assert bad.json()["type"] == "/problems/invalid-query"
        token = client.get(
            "/v1/tracks", params={"q": "artist:A", "pageSize": 1}
        ).json()["nextPageToken"]
        for params in (
            {"q": "artist:B", "pageToken": token},
            {"q": "artist:A", "sort": "title+", "pageToken": token},
        ):
            response = client.get("/v1/tracks", params=params)
            assert response.status_code == 400
            assert response.headers["content-type"].startswith(PROBLEM_MEDIA_TYPE)


def test_s5_1_1_4_detail(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app()
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        listed = client.get("/v1/tracks").json()["items"]
        one = listed[0]
        response = client.get(f"/v1/tracks/{one['id']}")
        assert response.status_code == 200
        assert response.json() == one
        missing = client.get("/v1/tracks/999999")
        assert missing.status_code == 404
        assert missing.json()["type"] == "/problems/not-found"

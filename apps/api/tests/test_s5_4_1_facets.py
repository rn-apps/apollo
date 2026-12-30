"""S5.4.1: the facets API."""

from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from beets.library import Library
from fastapi import FastAPI
from fastapi.testclient import TestClient

from apollo_api.app import create_app
from apollo_api.index.facets import split_artists
from apollo_api.index.scan import scan_paths
from apollo_api.index.snapshot import invalidate_all
from tests.conftest import TrackSpec

_TRACKS: list[TrackSpec] = [
    {"title": "x", "artist": "A", "album": "X", "genre": "Rock"},
    {"title": "y", "artist": "B", "album": "X", "genre": "Rock"},
    {"title": "z", "artist": "C", "album": "Y", "genre": "Rock"},
]


def _retag(app: FastAPI, edits: dict[str, dict[str, Any]]) -> None:
    def run(lib: Library) -> None:
        for item in lib.items():
            for key, value in edits.get(item.title, {}).items():
                setattr(item, key, value)
            item.store()

    app.state.library.submit(run).result()
    invalidate_all()


def _setup(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
    app: FastAPI,
    edits: dict[str, dict[str, Any]],
) -> None:
    root = fixture_library(_TRACKS)
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
    _retag(app, edits)


_GENRES = {
    "x": {"genres": ["Jazz", "Blues"]},
    "y": {"genres": ["Jazz", "Jazz"]},
    "z": {"genres": ["Rock"]},
}


def test_s5_4_1_1_counts_once_per_track(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app = create_app()
    with TestClient(app) as client:
        _setup(fixture_library, app, _GENRES)
        response = client.get("/v1/facets/genres")
        assert response.status_code == 200
        body = response.json()
        assert body["field"] == "genres"
        assert body["truncated"] is False
        assert body["values"] == [
            {"value": "Jazz", "count": 2},
            {"value": "Blues", "count": 1},
            {"value": "Rock", "count": 1},
        ]


def test_s5_4_1_2_artist_split() -> None:
    assert split_artists("A, B feat. C") == ["A", "B", "C"]
    assert split_artists("A ft. B") == ["A", "B"]
    assert split_artists("A Featuring B") == ["A", "B"]
    assert split_artists("Feather") == ["Feather"]
    assert split_artists(None) == []


def test_s5_4_1_3_contributors(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app = create_app()
    with TestClient(app) as client:
        root = fixture_library(
            [
                {"title": "x", "artist": "A", "album": "X", "genre": "Rock"},
                {"title": "y", "artist": "B", "album": "X", "genre": "Rock"},
            ]
        )
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        _retag(app, {"x": {"composers": ["A"]}})
        body = client.get("/v1/facets/contributors").json()
        assert body["values"] == [
            {"value": "A", "count": 1},
            {"value": "B", "count": 1},
        ]


def test_s5_4_1_4_prefix_and_limit(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app = create_app()
    with TestClient(app) as client:
        _setup(fixture_library, app, _GENRES)
        for prefix in ("bl", "BL"):
            body = client.get("/v1/facets/genres", params={"prefix": prefix}).json()
            assert [v["value"] for v in body["values"]] == ["Blues"]
        body = client.get("/v1/facets/genres", params={"limit": 1}).json()
        assert [v["value"] for v in body["values"]] == ["Jazz"]
        assert body["truncated"] is True
        assert client.get("/v1/facets/genres", params={"limit": 0}).status_code == 422
        assert client.get("/v1/facets/genres", params={"limit": 501}).status_code == 422
        bogus = client.get("/v1/facets/bogus")
        assert bogus.status_code == 422
        assert bogus.json()["type"] == "/problems/validation-error"


def test_s5_4_1_5_drilldown_is_exact(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app = create_app()
    with TestClient(app) as client:
        _setup(
            fixture_library,
            app,
            {
                "x": {"genres": ["Rock"]},
                "y": {"genres": ["Rock"]},
                "z": {"genres": ["Rock & Roll"]},
            },
        )
        url = "/v1/facets/genres/tracks"
        body = client.get(url, params={"value": "Rock"}).json()
        assert body["totalSize"] == 2
        assert {i["title"] for i in body["items"]} == {"x", "y"}
        narrowed = client.get(url, params={"value": "Rock", "q": "title:x"}).json()
        assert [i["title"] for i in narrowed["items"]] == ["x"]
        empty = client.get(url, params={"value": "Roc"}).json()
        assert empty["items"] == []
        assert empty["totalSize"] == 0
        assert client.get(url).status_code == 422
        assert (
            client.get("/v1/facets/bogus/tracks", params={"value": "Rock"}).status_code
            == 422
        )


def test_s5_4_1_6_drilldown_pages(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app = create_app()
    with TestClient(app) as client:
        _setup(
            fixture_library,
            app,
            {
                "x": {"genres": ["Rock"]},
                "y": {"genres": ["Rock"]},
                "z": {"genres": ["Rock & Roll"]},
            },
        )
        url = "/v1/facets/genres/tracks"
        first = client.get(url, params={"value": "Rock", "pageSize": 1}).json()
        assert len(first["items"]) == 1
        assert first["totalSize"] == 2
        token = first["nextPageToken"]
        assert token is not None
        second = client.get(
            url, params={"value": "Rock", "pageSize": 1, "pageToken": token}
        ).json()
        assert len(second["items"]) == 1
        assert second["items"][0]["id"] != first["items"][0]["id"]
        assert second["nextPageToken"] is None
        for params in (
            {"value": "Rock & Roll"},
            {"value": "Rock", "q": "title:x"},
        ):
            bad = client.get(url, params={**params, "pageToken": token})
            assert bad.status_code == 400
            assert bad.json()["type"] == "/problems/bad-request"
        other = client.get(
            "/v1/facets/composers/tracks", params={"value": "Rock", "pageToken": token}
        )
        assert other.status_code == 400

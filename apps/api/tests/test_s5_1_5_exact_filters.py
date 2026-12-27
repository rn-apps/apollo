"""S5.1.5: tracks by exact genre and artist."""

from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from beets.library import Library
from fastapi import FastAPI
from fastapi.testclient import TestClient

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.index.snapshot import invalidate_all
from tests.conftest import TrackSpec

_TRACKS: list[TrackSpec] = [
    {"title": "alpha", "artist": "P", "album": "X", "genre": "Rock"},
    {"title": "bravo", "artist": "P", "album": "X", "genre": "Rock"},
    {"title": "charlie", "artist": "Q", "album": "Y", "genre": "Rock"},
    {"title": "delta", "artist": "P", "album": "X", "genre": "Rock"},
    {"title": "echo", "artist": "Q", "album": "Y", "genre": "Jazz"},
]

_GENRES = {
    "alpha": {"genres": ["Rock"]},
    "bravo": {"genres": ["Rock"]},
    "charlie": {"genres": ["Rock", "Jazz"]},
    "delta": {"genres": ["Rock & Roll"]},
    "echo": {"genres": ["Jazz"]},
}

_URL = "/v1/tracks"


def _retag(app: FastAPI, edits: dict[str, dict[str, Any]]) -> None:
    def run(lib: Library) -> None:
        for item in lib.items():
            for key, value in edits.get(item.title, {}).items():
                setattr(item, key, value)
            item.store()

    app.state.library.submit(run).result()
    invalidate_all()


def _setup(
    fixture_library: Callable[[Sequence[TrackSpec]], Path], app: FastAPI
) -> None:
    root = fixture_library(_TRACKS)
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
    _retag(app, _GENRES)


def _titles(client: TestClient, params: dict[str, str]) -> list[str]:
    response = client.get(_URL, params=params)
    assert response.status_code == 200
    return [i["title"] for i in response.json()["items"]]


def test_s5_1_5_1_exact(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app = create_app()
    with TestClient(app) as client:
        _setup(fixture_library, app)
        body = client.get(_URL, params={"genre": "Rock"}).json()
        assert sorted(i["title"] for i in body["items"]) == [
            "alpha",
            "bravo",
            "charlie",
        ]
        counts = {
            v["value"]: v["count"]
            for v in client.get("/v1/facets/genres").json()["values"]
        }
        assert body["totalSize"] == counts["Rock"]


def test_s5_1_5_2_both(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app = create_app()
    with TestClient(app) as client:
        _setup(fixture_library, app)
        both = {"genre": "Rock", "artist": "P"}
        assert sorted(_titles(client, both)) == ["alpha", "bravo"]
        assert _titles(client, {**both, "q": "title:alpha"}) == ["alpha"]
        assert _titles(client, {**both, "sort": "title-"}) == ["bravo", "alpha"]
        assert sorted(_titles(client, {"artist": "Q"})) == ["charlie", "echo"]
        assert len(_titles(client, {"genre": ""})) == 5


def test_s5_1_5_3_paging(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app = create_app()
    with TestClient(app) as client:
        _setup(fixture_library, app)
        params: dict[str, str] = {"genre": "Rock", "pageSize": "1"}
        seen: list[str] = []
        tokens: list[str] = []
        token: str | None = None
        for _ in range(len(_TRACKS)):
            paged = params if token is None else {**params, "pageToken": token}
            body = client.get(_URL, params=paged).json()
            seen += [i["title"] for i in body["items"]]
            token = body["nextPageToken"]
            if token is None:
                break
            tokens.append(token)
        assert token is None
        assert sorted(seen) == ["alpha", "bravo", "charlie"]
        for other in (
            {"genre": "Jazz"},
            {"genre": "Rock", "artist": "P"},
            {},
        ):
            bad = client.get(_URL, params={**other, "pageToken": tokens[0]})
            assert bad.status_code == 400
            assert bad.json()["type"] == "/problems/bad-request"


def test_s5_1_5_4_unknown(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app = create_app()
    with TestClient(app) as client:
        _setup(fixture_library, app)
        response = client.get(_URL, params={"genre": "Nope"})
        assert response.status_code == 200
        body = response.json()
        assert body["items"] == []
        assert body["totalSize"] == 0
        assert body["nextPageToken"] is None

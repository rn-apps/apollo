"""S5.4.4: the facet summary route."""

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
    {"title": "w", "artist": "A", "album": "X", "genre": "Jazz"},
    {"title": "x", "artist": "B", "album": "X", "genre": "Jazz"},
    {"title": "y", "artist": "C", "album": "Y", "genre": "Jazz"},
    {"title": "z", "artist": "D", "album": "Z", "genre": "Rock"},
]

_EDITS: dict[str, dict[str, Any]] = {
    "w": {"genres": ["Jazz"], "album": "X", "albumartist": "A", "length": 10.0},
    "x": {"genres": ["Jazz"], "album": "X", "albumartist": "A", "length": 20.0},
    "y": {"genres": ["Jazz"], "album": "", "albumartist": "A", "length": 40.0},
    "z": {"genres": ["Rock"], "album": "Z", "albumartist": "D", "length": 80.0},
}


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


def _check(client: TestClient, tracks: int, albums: int, length: float) -> None:
    response = client.get("/v1/facets/genres/summary", params={"value": "Jazz"})
    assert response.status_code == 200
    assert response.json() == {
        "field": "genres",
        "value": "Jazz",
        "trackCount": tracks,
        "albumCount": albums,
        "totalLength": length,
    }
    listed = client.get("/v1/facets/genres/tracks", params={"value": "Jazz"}).json()
    assert listed["totalSize"] == tracks
    assert sum(i["length"] for i in listed["items"]) == length


def test_s5_4_4_1_summary(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app = create_app()
    with TestClient(app) as client:
        _setup(fixture_library, app, _EDITS)
        _check(client, tracks=3, albums=1, length=70)
        _retag(app, {"y": {"genres": ["Rock"]}})
        _check(client, tracks=2, albums=1, length=30)


def test_s5_4_4_2_unknown(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app = create_app()
    with TestClient(app) as client:
        _setup(fixture_library, app, _EDITS)
        bogus = client.get("/v1/facets/nope/summary", params={"value": "x"})
        assert bogus.status_code == 422
        assert bogus.json()["type"] == "/problems/validation-error"
        for value in ("Polka", ""):
            missing = client.get("/v1/facets/genres/summary", params={"value": value})
            assert missing.status_code == 404
            assert missing.json()["type"] == "/problems/not-found"

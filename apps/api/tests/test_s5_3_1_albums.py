"""S5.3.1: the albums API."""

import hashlib
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from beets.library import Library
from fastapi.testclient import TestClient

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.index.snapshot import invalidate_all
from tests.conftest import TrackSpec

_TRACKS: list[TrackSpec] = [
    {"title": "x1", "artist": "AA", "album": "X", "genre": "Rock"},
    {"title": "x2", "artist": "AA", "album": "X", "genre": "Rock"},
    {"title": "y1", "artist": "AA", "album": "Y", "genre": "Rock", "ext": "m4a"},
    {"title": "z1", "artist": "BB", "album": "Z", "genre": "Rock"},
]


def _retag(app: Any, edits: dict[str, dict[str, Any]]) -> None:
    def run(lib: Library) -> None:
        for item in lib.items():
            for key, value in edits.get(item.title, {}).items():
                setattr(item, key, value)
            item.store()

    app.state.library.submit(run).result()
    invalidate_all()


_YEARS: dict[str, dict[str, Any]] = {
    "x1": {"year": 2001},
    "x2": {"year": 2001},
    "y1": {"year": 1999},
    "z1": {"year": 2010},
}


def _setup(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> tuple[Any, Path]:
    root = fixture_library(_TRACKS)
    app = create_app()
    return app, root


def _scan(app: Any, root: Path, edits: dict[str, dict[str, Any]]) -> None:
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
    _retag(app, edits)


def _titles(body: dict[str, Any]) -> list[str]:
    return [t["title"] for t in body["items"]]


def test_s5_3_1_1_groups_tracks(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app, root = _setup(fixture_library)
    with TestClient(app) as client:
        _scan(app, root, _YEARS)
        response = client.get("/v1/albums")
        assert response.status_code == 200
        body = response.json()
        assert body["totalSize"] == 3
        x, y, z = body["items"]
        assert [a["album"] for a in body["items"]] == ["X", "Y", "Z"]
        assert [a["trackCount"] for a in body["items"]] == [2, 1, 1]
        assert [a["year"] for a in body["items"]] == [2001, 1999, 2010]
        assert x["genre"] == "Rock"
        assert x["formats"] == ["MP3"]
        assert len(y["formats"]) == 1
        assert y["formats"] != ["MP3"]
        assert z["albumartist"] == "BB"


def test_s5_3_1_2_stable_id(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app, root = _setup(fixture_library)
    with TestClient(app) as client:
        _scan(app, root, _YEARS)
        first = client.get("/v1/albums").json()["items"][0]
        album = first["id"]
        expected = hashlib.sha1(b"AA\0X", usedforsecurity=False).hexdigest()[:16]
        assert len(album) == 16
        assert album == expected
        invalidate_all()
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        again = client.get("/v1/albums").json()["items"][0]
        assert again["id"] == album
        one = client.get(f"/v1/albums/{album}")
        assert one.status_code == 200
        assert one.json() == again
        missing = client.get("/v1/albums/0000000000000000")
        assert missing.status_code == 404
        assert missing.json()["type"] == "/problems/not-found"


def test_s5_3_1_3_query_and_sort(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app, root = _setup(fixture_library)
    with TestClient(app) as client:
        _scan(app, root, {**_YEARS, "y1": {"year": 1999, "genres": ["Jazz"]}})
        found = client.get("/v1/albums", params={"q": "genres:Jazz"}).json()
        assert [a["album"] for a in found["items"]] == ["Y"]
        down = client.get("/v1/albums", params={"sort": "year-"}).json()
        assert [a["album"] for a in down["items"]] == ["Z", "X", "Y"]
        up = client.get("/v1/albums", params={"sort": "year+"}).json()
        assert [a["album"] for a in up["items"]] == ["Y", "X", "Z"]
        bad = client.get("/v1/albums", params={"sort": "bogus"})
        assert bad.status_code == 422
        assert bad.json()["type"] == "/problems/validation-error"


def test_s5_3_1_4_pages(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app, root = _setup(fixture_library)
    with TestClient(app) as client:
        _scan(app, root, _YEARS)
        first = client.get("/v1/albums", params={"pageSize": 2}).json()
        assert len(first["items"]) == 2
        assert first["nextPageToken"] is not None
        assert first["totalSize"] == 3
        second = client.get(
            "/v1/albums", params={"pageSize": 2, "pageToken": first["nextPageToken"]}
        ).json()
        assert [a["album"] for a in second["items"]] == ["Z"]
        assert second["nextPageToken"] is None
        bad = client.get(
            "/v1/albums",
            params={
                "pageSize": 2,
                "pageToken": first["nextPageToken"],
                "q": "genres:Rock",
            },
        )
        assert bad.status_code == 400
        assert bad.json()["type"] == "/problems/bad-request"


def test_s5_3_1_5_album_tracks(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    tracks: list[TrackSpec] = [
        {"title": t, "artist": "AA", "album": "X", "genre": "Rock"}
        for t in ("t2", "t1", "d2")
    ]
    root = fixture_library(tracks)
    app = create_app()
    with TestClient(app) as client:
        _scan(
            app,
            root,
            {
                "t2": {"disc": 1, "track": 2},
                "t1": {"disc": 1, "track": 1},
                "d2": {"disc": 2, "track": 1},
            },
        )
        album = client.get("/v1/albums").json()["items"][0]["id"]
        base = f"/v1/albums/{album}/tracks"
        assert _titles(client.get(base).json()) == ["t1", "t2", "d2"]
        assert _titles(client.get(base, params={"q": "title:t1"}).json()) == ["t1"]
        by_track = client.get(base, params={"sort": "track-"}).json()
        assert _titles(by_track)[0] == "t2"
        missing = client.get("/v1/albums/0000000000000000/tracks")
        assert missing.status_code == 404
        assert missing.json()["type"] == "/problems/not-found"

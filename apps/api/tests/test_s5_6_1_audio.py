"""S5.6.1: the track audio endpoint."""

import shutil
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from rn_forge.web import PROBLEM_MEDIA_TYPE

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from tests.conftest import TrackSpec

_TRACKS: list[TrackSpec] = [
    {"title": "a", "artist": "A", "album": "X", "genre": "Rock"}
]


def _first(client: TestClient) -> dict[str, Any]:
    response = client.get("/v1/tracks")
    assert response.status_code == 200
    return response.json()["items"][0]


def test_s5_6_1_1_streams_file(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app()
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        track = _first(client)
        response = client.get(f"/v1/tracks/{track['id']}/audio")
        assert response.status_code == 200
        assert response.headers["content-type"] == "audio/mpeg"
        assert response.headers["accept-ranges"] == "bytes"
        assert response.content == Path(track["path"]).read_bytes()


def test_s5_6_1_2_range(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app()
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        track = _first(client)
        size = Path(track["path"]).stat().st_size
        response = client.get(
            f"/v1/tracks/{track['id']}/audio", headers={"Range": "bytes=0-99"}
        )
        assert response.status_code == 206
        assert response.headers["content-range"] == f"bytes 0-99/{size}"
        assert len(response.content) == 100


def test_s5_6_1_3_missing_file(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app()
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        track = _first(client)
        Path(track["path"]).unlink()
        response = client.get(f"/v1/tracks/{track['id']}/audio")
        assert response.status_code == 409
        assert response.json()["type"] == "/problems/file-missing"
        assert track["path"] not in response.text
        unknown = client.get("/v1/tracks/999999/audio")
        assert unknown.status_code == 404
        assert unknown.json()["type"] == "/problems/not-found"


def test_s5_6_1_4_outside_root(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
    audio_fixtures: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    root = fixture_library(_TRACKS)
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    shutil.copy(audio_fixtures / "base.mp3", elsewhere / "base.mp3")
    app = create_app()
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        app.state.library.submit(lambda lib: scan_paths(lib, elsewhere)).result()
        items = client.get("/v1/tracks").json()["items"]
        outside = next(i for i in items if i["path"].startswith(str(elsewhere)))

        def boom(*args: object, **kwargs: object) -> None:
            raise AssertionError("file was served")

        monkeypatch.setattr("apollo_api.routes.tracks.FileResponse", boom)
        response = client.get(f"/v1/tracks/{outside['id']}/audio")
        assert response.status_code == 404
        assert response.json()["type"] == "/problems/not-found"
        assert response.headers["content-type"].startswith(PROBLEM_MEDIA_TYPE)

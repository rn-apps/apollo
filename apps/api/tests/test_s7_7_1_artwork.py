"""S7.7.1: the track artwork endpoint."""

import shutil
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from mediafile import Image, MediaFile
from rn_forge.commons import Process
from rn_forge.commons.runtime.commands import CommandResult, SubprocessRunner
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

_TRACKS: list[TrackSpec] = [
    {"title": "a", "artist": "A", "album": "X", "genre": "Rock"}
]


class _CountingRunner(SubprocessRunner):
    """A real runner that counts the ffmpeg conversions."""

    def __init__(self) -> None:
        self.conversions = 0

    def run(self, args: Sequence[str], *, cwd: Path | None = None) -> CommandResult:
        if args[0] == "ffmpeg" and "-i" in args:
            self.conversions += 1
        return super().run(args, cwd=cwd)


@pytest.fixture(scope="module")
def picture(tmp_path_factory: pytest.TempPathFactory) -> bytes:
    path = tmp_path_factory.mktemp("picture") / "red.jpg"
    Process.execute(
        "fixture-picture",
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=300x200",
        "-frames:v",
        "1",
        str(path),
    )
    return path.read_bytes()


def _embed(path: Path, data: bytes) -> None:
    media = MediaFile(str(path), id3v23=False)
    media.images = [Image(data)]
    media.save()


def _dimensions(data: bytes, tmp_path: Path) -> tuple[int, int]:
    path = tmp_path / "probe.jpg"
    path.write_bytes(data)
    result = Process.execute(
        "probe-image",
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "stream=width,height",
        "-of",
        "csv=p=0",
        str(path),
    )
    width, height = result.stdout.strip().split(",")
    return int(width), int(height)


def _first(client: TestClient) -> dict[str, Any]:
    response = client.get("/v1/tracks")
    assert response.status_code == 200
    return response.json()["items"][0]


def _art_files() -> list[str]:
    cache = get_settings().cache_path / "art"
    return sorted(p.name for p in cache.iterdir()) if cache.exists() else []


def _library(
    fixture_library: Callable[[Sequence[TrackSpec]], Path], picture: bytes
) -> Path:
    root = fixture_library(_TRACKS)
    for path in root.rglob("*.mp3"):
        _embed(path, picture)
    return root


def test_s7_7_1_1_original(
    fixture_library: Callable[[Sequence[TrackSpec]], Path], picture: bytes
) -> None:
    root = _library(fixture_library, picture)
    app = create_app()
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        response = client.get(f"/v1/tracks/{_first(client)['id']}/artwork")
        assert response.status_code == 200
        assert response.headers["content-type"] == "image/jpeg"
        assert response.content == picture


def test_s7_7_1_2_thumbnail(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
    picture: bytes,
    tmp_path: Path,
) -> None:
    root = _library(fixture_library, picture)
    runner = _CountingRunner()
    app = create_app(runner=runner)
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        url = f"/v1/tracks/{_first(client)['id']}/artwork"
        response = client.get(url, params={"size": 64})
        assert response.status_code == 200
        assert response.headers["content-type"] == "image/jpeg"
        width, height = _dimensions(response.content, tmp_path)
        assert width == 64
        assert height <= 64
        again = client.get(url, params={"size": 64})
        assert again.content == response.content
        assert runner.conversions == 1
        large = client.get(url, params={"size": 512})
        assert large.status_code == 200
        assert _dimensions(large.content, tmp_path)[0] == 300
        assert client.get(url, params={"size": 100}).status_code == 422
        files = _art_files()
        assert [name.partition("-")[2] for name in files] == ["512.jpg", "64.jpg"]


def test_s7_7_1_3_etag(
    fixture_library: Callable[[Sequence[TrackSpec]], Path], picture: bytes
) -> None:
    root = _library(fixture_library, picture)
    app = create_app()
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        url = f"/v1/tracks/{_first(client)['id']}/artwork"
        first = client.get(url)
        assert first.status_code == 200
        tag = first.headers["etag"]
        assert tag.startswith('"')
        assert tag.endswith('"')
        assert first.headers["cache-control"] == "private, no-cache"
        for header in (tag, f'"other", W/{tag}', "*"):
            response = client.get(url, headers={"If-None-Match": header})
            assert response.status_code == 304
            assert response.content == b""
            assert response.headers["etag"] == tag
            assert response.headers["cache-control"] == "private, no-cache"
        other = client.get(url, headers={"If-None-Match": '"other"'})
        assert other.status_code == 200
        assert client.get(url, params={"size": 64}).headers["etag"] != tag


def test_s7_7_1_4_none(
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
        track = _first(client)
        url = f"/v1/tracks/{track['id']}/artwork"
        response = client.get(url)
        assert response.status_code == 404
        assert response.json()["type"] == "/problems/not-found"
        assert "has no artwork" in response.json()["detail"]
        assert client.get("/v1/tracks/999999/artwork").status_code == 404
        Path(track["path"]).unlink()
        gone = client.get(url)
        assert gone.status_code == 409
        assert gone.json()["type"] == "/problems/file-missing"

        app.state.library.submit(lambda lib: scan_paths(lib, elsewhere)).result()
        items = client.get("/v1/tracks").json()["items"]
        outside = next(i for i in items if i["path"].startswith(str(elsewhere)))

        def boom(*args: object, **kwargs: object) -> None:
            raise AssertionError("artwork was read")

        monkeypatch.setattr("apollo_api.routes.tracks.artwork_response", boom)
        response = client.get(f"/v1/tracks/{outside['id']}/artwork")
        assert response.status_code == 404
        assert response.json()["type"] == "/problems/not-found"


def test_s7_7_1_5_no_ffmpeg(
    fixture_library: Callable[[Sequence[TrackSpec]], Path], picture: bytes
) -> None:
    root = _library(fixture_library, picture)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        url = f"/v1/tracks/{_first(client)['id']}/artwork"
        response = client.get(url, params={"size": 64})
        assert response.status_code == 200
        assert response.content == picture
        assert _art_files() == []

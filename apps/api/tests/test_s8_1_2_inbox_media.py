"""S8.1.2: the inbox audio and artwork routes."""

import shutil
from collections.abc import Callable, Sequence
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from mediafile import Image, MediaFile
from rn_forge.commons import Process
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

Build = Callable[[Sequence[TrackSpec]], Path]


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


def _stage(fixture_library: Build, name: str) -> Path:
    """Build one track and move it to that name under the inbox."""
    ext = Path(name).suffix[1:]
    root = fixture_library(
        [{"title": "t", "artist": "A", "album": "X", "genre": "Rock", "ext": ext}]
    )
    staged = get_settings().inbox_path / name
    staged.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(root / "Rock" / "A" / "X" / f"t.{ext}", staged)
    return staged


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


def test_s8_1_2_1_audio(fixture_library: Build) -> None:
    staged = _stage(fixture_library, "a/one.mp3")
    data = staged.read_bytes()
    other = _stage(fixture_library, "two.m4a")
    with TestClient(create_app(runner=FakeRunner())) as client:
        params = {"path": "a/one.mp3"}
        response = client.get("/v1/inbox/audio", params=params)
        assert response.status_code == 200, response.text
        assert response.headers["content-type"] == "audio/mpeg"
        assert response.content == data
        part = client.get(
            "/v1/inbox/audio", params=params, headers={"Range": "bytes=0-99"}
        )
        assert part.status_code == 206
        assert part.headers["content-range"] == f"bytes 0-99/{len(data)}"
        assert part.content == data[:100]
        m4a = client.get("/v1/inbox/audio", params={"path": other.name})
        assert m4a.status_code == 200
        assert m4a.headers["content-type"] == "audio/mp4"


def test_s8_1_2_2_artwork(
    fixture_library: Build, picture: bytes, tmp_path: Path
) -> None:
    staged = _stage(fixture_library, "art.mp3")
    media = MediaFile(str(staged), id3v23=False)
    media.images = [Image(picture)]
    media.save()
    _stage(fixture_library, "plain.mp3")
    with TestClient(create_app()) as client:
        url = "/v1/inbox/artwork"
        original = client.get(url, params={"path": "art.mp3"})
        assert original.status_code == 200, original.text
        assert original.headers["content-type"] == "image/jpeg"
        assert original.content == picture
        small = client.get(url, params={"path": "art.mp3", "size": 64})
        assert small.status_code == 200
        assert small.headers["content-type"] == "image/jpeg"
        width, height = _dimensions(small.content, tmp_path)
        assert width <= 64
        assert height <= 64
        again = client.get(
            url,
            params={"path": "art.mp3", "size": 64},
            headers={"If-None-Match": small.headers["etag"]},
        )
        assert again.status_code == 304
        assert again.content == b""
        bad = client.get(url, params={"path": "art.mp3", "size": 100})
        assert bad.status_code == 422
        none = client.get(url, params={"path": "plain.mp3"})
        assert none.status_code == 404
        assert none.json()["type"] == "/problems/not-found"
        assert "has no artwork" in none.json()["detail"]


def test_s8_1_2_3_outside(
    fixture_library: Build, monkeypatch: pytest.MonkeyPatch
) -> None:
    staged = _stage(fixture_library, "one.mp3")
    library_file = get_settings().library_root / "outside.mp3"
    shutil.copy(staged, library_file)
    escape = "../../library/outside.mp3"
    assert (get_settings().inbox_path / escape).is_file()

    def boom(*args: object, **kwargs: object) -> None:
        raise AssertionError("file was read")

    with TestClient(create_app(runner=FakeRunner())) as client:
        monkeypatch.setattr("apollo_api.routes.inbox.artwork_response", boom)
        monkeypatch.setattr("apollo_api.routes.inbox.audio_response", boom)
        for url in ("/v1/inbox/audio", "/v1/inbox/artwork"):
            for path in (escape, str(library_file), "missing.mp3"):
                response = client.get(url, params={"path": path})
                assert response.status_code == 404, (url, path)
                assert response.json()["type"] == "/problems/not-found"
                assert path in response.json()["detail"]

"""S15.1.2: the mutation gate compares a library and undoes every change."""

import shutil
from collections.abc import Callable, Sequence
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from mediafile import Image, MediaFile
from rn_forge.commons import Process

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from tests import gates
from tests.audio_tools import AudioRunner, long_audio
from tests.conftest import TrackSpec

Fixture = Callable[[Sequence[TrackSpec]], Path]

_PICTURE = b"\x89PNG\r\n\x1a\n" + b"\0" * 32


def _spec(title: str, track: int) -> TrackSpec:
    return {
        "title": title,
        "artist": "A",
        "album": "X",
        "genre": "Rock",
        "track": track,
    }


def _media(path: Path) -> MediaFile:
    return MediaFile(str(path))


def test_s15_1_2_1_compare(fixture_library: Fixture, tmp_path: Path) -> None:
    root = fixture_library(
        [_spec(title, n) for n, title in enumerate(("One", "Two", "Three", "Four"), 1)]
    )
    copy = tmp_path / "copy"
    assert len(gates.copy_sample(root, copy, 10)) == 4
    before = gates.capture(copy)
    assert gates.differences(gates.capture(root), before, exact=True) == []

    folder = Path("Rock/A/X")
    tagged = _media(copy / folder / "One.mp3")
    tagged.title = "Changed"
    tagged.save()
    pictured = _media(copy / folder / "Two.mp3")
    pictured.images = [Image(_PICTURE)]
    pictured.save()
    shutil.move(copy / folder / "Three.mp3", copy / folder / "Moved.mp3")
    encoded = tmp_path / "encoded.mp3"
    Process.execute(
        "re-encode",
        "ffmpeg",
        "-v",
        "error",
        "-i",
        str(copy / folder / "Four.mp3"),
        "-b:a",
        "32k",
        str(encoded),
    )
    shutil.move(encoded, copy / folder / "Four.mp3")

    found = gates.differences(before, gates.capture(copy), exact=False)
    assert f"{folder}/One.mp3: changed title" in found
    assert f"{folder}/Two.mp3: changed art" in found
    assert f"{folder}/Three.mp3: removed" in found
    assert f"{folder}/Moved.mp3: added" in found
    assert f"{folder}/Four.mp3: changed audio" in found
    assert not any(line.endswith("sha256") for line in found)
    assert f"{folder}/One.mp3: changed audio" not in found


def test_s15_1_2_2_fixtures(
    fixture_library: Fixture, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    titles = ("One", "Two", "Three")
    root = fixture_library([_spec(title, n) for n, title in enumerate(titles, 1)])
    for number, title in enumerate(titles, 1):
        long_audio(
            root / "Rock" / "A" / "X" / f"{title}.mp3",
            title=title,
            artist="A",
            albumartist="A",
            album="X",
            genres=["Rock"],
            track=number,
        )
    gates.gate_env(monkeypatch, root, tmp_path / "state")
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        assert gates.run_mutations(client, app, root) == []

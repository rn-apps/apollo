"""The gates of F15.1 on a real folder and at scale; see the development guide."""

import statistics
import time
from pathlib import Path

import pytest
from beets.library import Item, Library
from beets.util import bytestring_path
from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.index.actor import open_library_actor
from apollo_api.platform.runtime import prepare
from apollo_api.platform.settings import get_settings
from tests import gates

pytestmark = pytest.mark.library_mutation

TRACKS = 12_000
GENRES = ("Blues", "Classical", "Folk", "Jazz", "Pop", "Rock")


def _source() -> Path:
    source = gates.source_library()
    if source is None:
        pytest.skip("APOLLO_GATE_LIBRARY is not set")
    assert source.is_dir(), f"APOLLO_GATE_LIBRARY={source} is not a folder"
    return source


def test_gate_path_fidelity(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    source = _source()
    out = gates.out_dir(tmp_path)
    gates.gate_env(monkeypatch, source, tmp_path / "state")
    before = gates.snapshot_files(source)
    exceptions = gates.read_exceptions(out / "path_exceptions.yaml")
    result = gates.check_fidelity(source, exceptions)
    report = out / "path-fidelity.md"
    gates.write_report(result, report)
    assert gates.snapshot_files(source) == before
    assert result.moves == [], f"unaccepted moves, see {report}"


def test_gate_rescan(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    source = _source()
    gates.gate_env(monkeypatch, source, tmp_path / "state")
    before = gates.snapshot_files(source)
    assert gates.rescan(source) == 0
    assert gates.snapshot_files(source) == before


def _seed(lib: Library, root: Path) -> None:
    """Add the generated tracks in one transaction; their files are not created."""
    if len(lib.items()):
        return
    with lib.transaction():
        for number in range(TRACKS):
            album = number // 11
            # An album has one artist, and the albums cycle through 850 of them.
            artist = f"Artist {album % 850:03d}"
            name = f"Album {album:04d}"
            path = root / artist / name / f"{number}.mp3"
            lib.add(
                Item(
                    title=f"Track {number:06d}",
                    artist=artist,
                    albumartist=artist,
                    album=name,
                    genres=[GENRES[album % len(GENRES)]],
                    track=number % 11 + 1,
                    path=bytestring_path(str(path)),
                )
            )


def test_gate_index_reads(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    out = gates.out_dir(tmp_path)
    root = out / "library"
    root.mkdir(exist_ok=True)
    gates.gate_env(monkeypatch, root, out / "state")
    settings = get_settings()
    prepare(settings)
    actor = open_library_actor(settings)
    try:
        actor.submit(lambda lib: _seed(lib, settings.library_root)).result()
    finally:
        actor.close()

    timings: list[float] = []
    with TestClient(create_app(runner=FakeRunner())) as client:
        params: dict[str, str | int] = {"pageSize": 100, "sort": "title+"}
        for _ in range(6):
            started = time.perf_counter()
            response = client.get("/v1/tracks", params=params)
            timings.append(time.perf_counter() - started)
            assert response.status_code == 200, response.text
            page = response.json()
            assert page["totalSize"] == TRACKS
            assert len(page["items"]) == 100
            params["pageToken"] = page["nextPageToken"]
    median = statistics.median(timings)
    print(f"median page read: {median:.3f} s")
    assert median < 0.25

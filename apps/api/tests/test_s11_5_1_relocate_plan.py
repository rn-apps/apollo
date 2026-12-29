"""S11.5.1: a dry run says where each selected file would move, and why some cannot."""

import os
import shutil
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest
from beets.util import bytestring_path
from fastapi.testclient import TestClient
from mediafile import MediaFile
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from tests.conftest import TrackSpec

Fixture = Callable[[Sequence[TrackSpec]], Path]


def _spec(title: str, album: str) -> TrackSpec:
    return {"title": title, "artist": "A", "album": album, "genre": "Rock"}


def _retag(path: Path, **tags: Any) -> None:
    media = MediaFile(str(path))
    for name, value in tags.items():
        setattr(media, name, value)
    media.save()


@contextmanager
def _scanned(root: Path) -> Iterator[tuple[TestClient, Any, dict[Path, int]]]:
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        items = client.get("/v1/tracks").json()["items"]
        yield client, app, {Path(i["path"]): i["id"] for i in items}


def _post(client: TestClient, **body: Any) -> Any:
    return client.post("/v1/relocate/plan", json=body)


def _plan(client: TestClient, **body: Any) -> Any:
    response = _post(client, **body)
    assert response.status_code == 200, response.text
    return response.json()


def _codes(plan: Any) -> dict[int, str]:
    return {r["id"]: r["code"] for r in plan["refusals"]}


def test_s11_5_1_1_moves(fixture_library: Fixture) -> None:
    root = fixture_library(
        [_spec("Album", "X"), _spec("Disc", "X"), _spec("Placed", "X")]
    )
    folder = root / "Rock/A/X"
    _retag(folder / "Album.mp3", album="Y")
    _retag(folder / "Disc.mp3", disc=2)
    before = sorted(root.rglob("*"))
    with _scanned(root) as (client, _, ids):
        plan = _plan(client, ids=list(ids.values()))
        moves = {item["id"]: item["relocation"] for item in plan["items"]}
        base = root.resolve() / "Rock/A"
        assert moves == {
            ids[folder / "Album.mp3"]: {
                "from": str(folder / "Album.mp3"),
                "to": str(base / "Y/Album.mp3"),
            },
            ids[folder / "Disc.mp3"]: {
                "from": str(folder / "Disc.mp3"),
                "to": str(base / "X/Disc 02/Disc.mp3"),
            },
        }
        assert plan["affected"] == 2
        assert plan["truncated"] is False
        assert plan["refusals"] == []
        assert sorted(root.rglob("*")) == before


def test_s11_5_1_2_refusals(
    fixture_library: Fixture, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = fixture_library(
        [
            _spec("Untagged", "X"),
            _spec("Outside", "X"),
            _spec("Missing", "X"),
            _spec("Exists", "X"),
            _spec("Exists", "Y"),
            _spec("Taken", "X"),
            _spec("Taken", "Z"),
            _spec("Move", "X"),
        ]
    )
    folder = root / "Rock/A/X"
    _retag(folder / "Untagged.mp3", genre=None)
    _retag(folder / "Exists.mp3", album="Y")
    _retag(folder / "Taken.mp3", album="Y")
    _retag(root / "Rock/A/Z/Taken.mp3", album="Y")
    _retag(folder / "Move.mp3", album="Y")
    outside = tmp_path / "outside.mp3"
    shutil.copy(folder / "Outside.mp3", outside)
    with _scanned(root) as (client, app, ids):
        untagged = ids[folder / "Untagged.mp3"]
        away = ids[folder / "Outside.mp3"]
        missing = ids[folder / "Missing.mp3"]
        exists = ids[folder / "Exists.mp3"]
        first = ids[folder / "Taken.mp3"]
        second = ids[root / "Rock/A/Z/Taken.mp3"]
        move = ids[folder / "Move.mp3"]

        def move_outside(lib: Any) -> None:
            item = lib.get_item(away)
            item.path = bytestring_path(str(outside))
            item.store()

        app.state.library.submit(move_outside).result()
        (folder / "Missing.mp3").unlink()

        plan = _plan(client, ids=[untagged, away, missing, exists, first, second])
        assert [item["id"] for item in plan["items"]] == [first]
        assert _codes(plan) == {
            untagged: "incomplete-tags",
            away: "outside-library",
            missing: "source-missing",
            exists: "destination-exists",
            second: "destination-taken",
        }
        messages = {r["id"]: r["message"] for r in plan["refusals"]}
        assert messages[untagged] == "Missing genres"

        assert [item["id"] for item in _plan(client, ids=[move])["items"]] == [move]
        # The nearest existing ancestor of the move's destination.
        album = root.resolve() / "Rock/A/Y"
        module = "apollo_api.workflows.relocate"

        with monkeypatch.context() as patch:
            patch.setattr(f"{module}.MAX_PATH_BYTES", 10)
            assert _codes(_plan(client, ids=[move])) == {move: "path-too-long"}

        access = os.access
        for locked in (album, folder.resolve()):
            with monkeypatch.context() as patch:
                patch.setattr(
                    f"{module}.os.access",
                    lambda path, mode, locked=locked: (
                        Path(path) != locked and access(path, mode)
                    ),
                )
                assert _codes(_plan(client, ids=[move])) == {move: "permission-denied"}

        stat = Path.stat

        def other_volume(path: Path, **kwargs: Any) -> os.stat_result:
            result = stat(path, **kwargs)
            if path != album:
                return result
            values = list(result)
            values[2] = result.st_dev + 1
            return os.stat_result(values)

        with monkeypatch.context() as patch:
            patch.setattr(f"{module}.Path.stat", other_volume)
            assert _codes(_plan(client, ids=[move])) == {move: "cross-volume"}


def test_s11_5_1_3_scope(fixture_library: Fixture) -> None:
    root = fixture_library([_spec("One", "X"), _spec("Two", "X")])
    folder = root / "Rock/A/X"
    _retag(folder / "One.mp3", album="Y")
    with _scanned(root) as (client, _, ids):
        track_id = ids[folder / "One.mp3"]
        by_ids = _plan(client, ids=[track_id])
        by_query = _plan(client, query="album:Y")
        assert by_query["items"] == by_ids["items"]
        assert [item["id"] for item in by_ids["items"]] == [track_id]
        assert _post(client, ids=[track_id], query="album:Y").status_code == 422
        assert _post(client).status_code == 422

        token = by_ids["planToken"]
        assert _plan(client, ids=[track_id])["planToken"] == token
        source = folder / "One.mp3"
        stat = source.stat()
        os.utime(source, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))
        touched = _plan(client, ids=[track_id])["planToken"]
        assert touched != token
        destination = root / "Rock/A/Y/One.mp3"
        destination.parent.mkdir(parents=True)
        destination.touch()
        assert _plan(client, ids=[track_id])["planToken"] != touched

"""S13.4.1: export a playlist to M3U8."""

from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from apollo_api.app import create_app
from apollo_api.platform.models import AuditOp
from tests.conftest import TrackSpec
from tests.test_s13_1_1_playlists import (
    _TRACKS,
    _audit,
    _create,
    _preview,
    _setup,
    _undo,
)

_URL = "/v1/playlists"


def _export(client: TestClient, pid: str) -> dict[str, Any]:
    url = f"{_URL}/{pid}/export"
    plan = client.post(url, json={})
    assert plan.status_code == 200, plan.text
    done = client.post(
        url, json={"dryRun": False, "planToken": plan.json()["planToken"]}
    )
    assert done.status_code == 200, done.text
    return done.json()


def _titles(file: Path) -> list[str]:
    lines = file.read_text(encoding="utf-8").splitlines()
    return [line.split(" - ")[1] for line in lines if line.startswith("#EXTINF:")]


def test_s13_4_1_1_export(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
    tmp_path: Path,
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app()
    with TestClient(app, raise_server_exceptions=False) as client:
        one, two, three = _setup(client, app, root)
        pid, _ = _create(client, "Mix", [three, one, two])
        url = f"{_URL}/{pid}/export"
        file = tmp_path / "Playlists" / "Mix.m3u8"

        plan = client.post(url, json={})
        assert plan.status_code == 200, plan.text
        assert plan.json()["items"] == [
            {
                "id": 0,
                "path": "Playlist: Mix",
                "before": {"file": None},
                "after": {"file": str(file.resolve()), "tracks": 3},
                "relocation": None,
            }
        ]
        assert not file.parent.exists()
        stale = client.post(url, json={"dryRun": False, "planToken": "x"})
        assert stale.status_code == 409
        assert not file.parent.exists()

        done = _export(client, pid)
        assert done["path"] == str(file.resolve())
        assert done["tracks"] == 3
        lines = file.read_text(encoding="utf-8").splitlines()
        assert lines[0] == "#EXTM3U"
        assert lines[1] == "#EXTINF:-1,C - Three"  # under a second long
        assert lines[2] == str((root / "Rock/C/X/Three.mp3").resolve())
        assert _titles(file) == ["Three", "One", "Two"]
        assert file.read_text(encoding="utf-8").endswith("\n")
        assert list(file.parent.iterdir()) == [file]
        assert client.get(f"{_URL}/{pid}").json()["exportPath"] == str(file.resolve())
        [entry] = [e for e in _audit(client, app) if e.op == AuditOp.EXPORT]
        assert entry.batch_id == done["batchId"]
        assert entry.path_before == entry.path_after == str(file.resolve())
        assert entry.backup_path is None

        smart = client.post(
            _URL, json={"name": "Smart", "kind": "smart", "query": "title:Two"}
        ).json()
        made = client.post(
            _URL,
            json={
                "name": "Smart",
                "kind": "smart",
                "query": "title:Two",
                "dryRun": False,
                "planToken": smart["planToken"],
            },
        ).json()
        _export(client, made["playlistId"])
        assert _titles(file.parent / "Smart.m3u8") == ["Two"]


def test_s13_4_1_2_names(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
    tmp_path: Path,
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app()
    with TestClient(app, raise_server_exceptions=False) as client:
        ids = _setup(client, app, root)
        folder = (tmp_path / "Playlists").resolve()
        for name, file in [("../a/b:c", "_._a_b_c"), (".hidden", "_hidden")]:
            pid, _ = _create(client, name, ids)
            assert _export(client, pid)["path"] == str(folder / f"{file}.m3u8")
        assert sorted(p.name for p in folder.iterdir()) == [
            "_._a_b_c.m3u8",
            "_hidden.m3u8",
        ]


def test_s13_4_1_3_undo(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
    tmp_path: Path,
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app()
    with TestClient(app, raise_server_exceptions=False) as client:
        ids = _setup(client, app, root)
        pid, _ = _create(client, "Mix", ids)
        file = (tmp_path / "Playlists" / "Mix.m3u8").resolve()

        batch = _export(client, pid)["batchId"]
        assert _preview(client, batch)["items"] == [
            {
                "id": 0,
                "path": str(file),
                "before": {"file": str(file)},
                "after": {"file": None},
                "relocation": None,
            }
        ]
        _undo(client, batch)
        assert not file.exists()
        assert client.get(f"{_URL}/{pid}").json()["exportPath"] is None

        file.write_text("mine\n", encoding="utf-8")
        batch = _export(client, pid)["batchId"]
        assert _titles(file) == ["One", "Two", "Three"]
        assert _preview(client, batch)["items"][0]["after"] == {
            "file": "previous version"
        }
        _undo(client, batch)
        assert file.read_text(encoding="utf-8") == "mine\n"
        assert client.get(f"{_URL}/{pid}").json()["exportPath"] == str(file)

        batch = _export(client, pid)["batchId"]
        file.write_text("edited\n", encoding="utf-8")
        plan = _preview(client, batch)
        assert plan["items"] == []
        assert [r["code"] for r in plan["refusals"]] == ["changed-since"]
        assert file.read_text(encoding="utf-8") == "edited\n"

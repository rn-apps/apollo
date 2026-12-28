"""S8.4.2: the job that moves a plan's ready files into the library."""

import os
import shutil
from collections.abc import Sequence
from functools import partial
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from rn_forge.commons.fs.paths import PathUtils

from apollo_api.index.scan import add_item
from apollo_api.platform.settings import get_settings
from apollo_api.workflows import promote as workflow
from tests.test_s8_1_1_inbox import (
    Build,
    _client,  # pyright: ignore[reportPrivateUsage]
    _stage,  # pyright: ignore[reportPrivateUsage]
)
from tests.test_s8_4_1_promote_plan import (
    _complete,  # pyright: ignore[reportPrivateUsage]
    _promote,  # pyright: ignore[reportPrivateUsage]
    _snapshot,  # pyright: ignore[reportPrivateUsage]
)
from tests.test_s14_2_1_undo import (
    _apply,  # pyright: ignore[reportPrivateUsage]
    _entries,  # pyright: ignore[reportPrivateUsage]
    _undo,  # pyright: ignore[reportPrivateUsage]
    _wait,  # pyright: ignore[reportPrivateUsage]
)


def _request(client: TestClient, paths: Sequence[str], token: str | None) -> Any:
    body = {"paths": list(paths), "dryRun": False, "planToken": token}
    return client.post("/v1/inbox/promote", json=body)


def _run(client: TestClient, paths: Sequence[str]) -> dict[str, Any]:
    token = _promote(client, list(paths))["planToken"]
    response = _request(client, paths, token)
    assert response.status_code == 202, response.text
    job = _wait(client, response.json()["jobId"])
    assert job["state"] == "succeeded", job
    assert job["type"] == "inbox_promote"
    return job["result"]


def _tracks(client: TestClient) -> list[dict[str, Any]]:
    return client.get("/v1/tracks").json()["items"]


def test_s8_4_2_1_promotes_ready(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["sub/a.mp3", "b.mp3"])
    _complete(inbox / "sub" / "a.mp3")
    _complete(inbox / "b.mp3", language=None)
    data = (inbox / "sub" / "a.mp3").read_bytes()
    destination = get_settings().library_root / "Rock" / "A" / "X" / "t0.mp3"
    with _client() as client:
        result = _run(client, ["sub/a.mp3", "b.mp3"])
        assert (result["promoted"], result["failed"]) == (1, [])
        assert destination.read_bytes() == data
        (track,) = _tracks(client)
        assert Path(track["path"]) == destination
        assert not (inbox / "sub").exists()
        assert (inbox / "b.mp3").is_file()
        (entry,) = _entries(client, client.app, result["batchId"])
        assert (entry.op, entry.state) == ("inbox_promote", "done")
        assert entry.item_id == track["id"]


@pytest.mark.parametrize("fault", ["copy", "index", "unlink"])
def test_s8_4_2_2_partial_failure(
    fixture_library: Build, monkeypatch: pytest.MonkeyPatch, fault: str
) -> None:
    inbox = _stage(fixture_library, ["a.mp3", "b.mp3", "c.mp3"])
    _complete(inbox / "a.mp3")
    _complete(inbox / "b.mp3", album="Y")
    _complete(inbox / "c.mp3")
    data = (inbox / "b.mp3").read_bytes()
    library = get_settings().library_root
    copy2, unlink = shutil.copy2, Path.unlink

    def failing_copy(source: Any, target: Any) -> Any:
        if Path(source).name != "b.mp3":
            return copy2(source, target)
        Path(target).write_bytes(b"part")
        raise OSError("disk full")

    def failing_add(lib: Any, path: Path) -> int:
        if path.name == "t1.mp3":
            raise OSError("index failed")
        return add_item(lib, path)

    def failing_unlink(self: Path, missing_ok: bool = False) -> None:
        if self.name == "b.mp3":
            raise PermissionError("locked")
        unlink(self, missing_ok)

    with _client() as client:
        if fault == "copy":
            monkeypatch.setattr(shutil, "copy2", failing_copy)
        elif fault == "index":
            monkeypatch.setattr(workflow, "add_item", failing_add, raising=False)
        else:
            monkeypatch.setattr(Path, "unlink", failing_unlink)
        result = _run(client, ["a.mp3", "b.mp3", "c.mp3"])
        assert result["promoted"] == 2
        assert [f["path"] for f in result["failed"]] == ["b.mp3"]
        assert result["failed"][0]["reason"]
        entries = _entries(client, client.app, result["batchId"])
        states = {Path(str(e.path_before)).name: e.state for e in entries}
        assert states == {"a.mp3": "done", "b.mp3": "failed", "c.mp3": "done"}
        assert (inbox / "b.mp3").read_bytes() == data
        assert not (library / "Rock" / "A" / "Y").exists()
        assert not list(library.rglob("*.tmp"))
        assert sorted(Path(t["path"]).name for t in _tracks(client)) == [
            "t0.mp3",
            "t2.mp3",
        ]


def test_s8_4_2_2b_prune_failure(
    fixture_library: Build, monkeypatch: pytest.MonkeyPatch
) -> None:
    inbox = _stage(fixture_library, ["sub/a.mp3"])
    _complete(inbox / "sub" / "a.mp3")
    destination = get_settings().library_root / "Rock" / "A" / "X" / "t0.mp3"
    prune = PathUtils.prune_empty_parents

    def failing_prune(start: Any, stop: Any) -> None:
        if Path(stop) == get_settings().inbox_path:
            raise PermissionError("locked")
        prune(start, stop)

    monkeypatch.setattr(PathUtils, "prune_empty_parents", failing_prune)
    with _client() as client:
        result = _run(client, ["sub/a.mp3"])
        assert (result["promoted"], result["failed"]) == (1, [])
        assert destination.is_file()
        assert len(_tracks(client)) == 1


@pytest.mark.parametrize("case", ["occupied", "rewritten", "vanished"])
def test_s8_4_2_2c_never_loses_a_file(
    fixture_library: Build, monkeypatch: pytest.MonkeyPatch, case: str
) -> None:
    inbox = _stage(fixture_library, ["a.mp3"])
    _complete(inbox / "a.mp3")
    source = inbox / "a.mp3"
    data = source.read_bytes()
    library = get_settings().library_root
    destination = library / "Rock" / "New" / "t0.mp3"
    mtime_ns = source.stat().st_mtime_ns

    def rewriting_add(lib: Any, path: Path) -> int:
        item_id = add_item(lib, path)
        source.write_bytes(b"newer")
        os.utime(source, ns=(mtime_ns + 10**9, mtime_ns + 10**9))
        return item_id

    def vanishing_add(lib: Any, path: Path) -> int:
        item_id = add_item(lib, path)
        source.unlink()
        return item_id

    with _client() as client:
        app: Any = client.app
        act = partial(
            workflow.promote_file,
            source=source,
            destination=destination,
            mtime_ns=mtime_ns,
            settings=get_settings(),
        )
        if case == "occupied":
            destination.parent.mkdir(parents=True)
            destination.write_bytes(b"theirs")
            with pytest.raises(FileExistsError):
                app.state.library.submit(act).result()
            assert destination.read_bytes() == b"theirs"
            assert source.read_bytes() == data
            assert not list(library.rglob("*.tmp"))
        elif case == "rewritten":
            monkeypatch.setattr(workflow, "add_item", rewriting_add)
            with pytest.raises(Exception, match="changed since the plan"):
                app.state.library.submit(act).result()
            assert source.read_bytes() == b"newer"
            assert not destination.parent.exists()
            assert _tracks(client) == []
        else:
            monkeypatch.setattr(workflow, "add_item", vanishing_add)
            item_id = app.state.library.submit(act).result().item_id
            assert destination.read_bytes() == data
            assert [t["id"] for t in _tracks(client)] == [item_id]


def test_s8_4_2_3_stale(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["a.mp3", "b.mp3", "c.mp3"])
    _complete(inbox / "a.mp3")
    _complete(inbox / "b.mp3")
    _complete(inbox / "c.mp3", language=None)
    existing = get_settings().library_root / "Rock" / "A" / "X" / "t1.mp3"

    def stale(response: Any) -> None:
        assert response.status_code == 409, response.text
        assert response.json()["type"].endswith("/problems/plan-stale")

    with _client() as client:
        token = _promote(client, ["a.mp3"])["planToken"]
        _complete(inbox / "a.mp3", year=1999)
        mtime_ns = (inbox / "a.mp3").stat().st_mtime_ns + 10**9
        os.utime(inbox / "a.mp3", ns=(mtime_ns, mtime_ns))
        stale(_request(client, ["a.mp3"], token))
        token = _promote(client, ["b.mp3"])["planToken"]
        existing.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(inbox / "b.mp3", existing)
        stale(_request(client, ["b.mp3"], token))
        stale(_request(client, ["a.mp3"], None))
        token = _promote(client, ["c.mp3"])["planToken"]
        response = _request(client, ["c.mp3"], token)
        assert response.status_code == 422, response.text
        assert "no file is ready to promote" in response.text
        response = client.post("/v1/jobs", json={"type": "inbox_promote"})
        assert response.status_code == 422, response.text
        assert "queued through its own route" in response.text
        assert client.get("/v1/jobs").json()["items"] == []


def test_s8_4_2_4_undo(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["sub/a.mp3", "b.mp3"])
    _complete(inbox / "sub" / "a.mp3")
    _complete(inbox / "b.mp3")
    before = _snapshot(inbox)
    with _client() as client:
        batch = _run(client, ["sub/a.mp3", "b.mp3"])["batchId"]
        preview = _undo(client, batch).json()
        assert (len(preview["items"]), preview["refusals"]) == (2, [])
        job = _apply(client, batch)
        assert job["state"] == "succeeded"
        assert job["result"]["failed"] == []
        assert _snapshot(inbox) == before
        assert _tracks(client) == []

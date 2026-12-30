"""S8.5.1: the intake route and job."""

from __future__ import annotations

import asyncio
import shutil
import time
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner
from rn_forge.sqlalchemy.jobs import JobCancelled, JobContext

from apollo_api.app import create_app
from apollo_api.platform.runtime import prepare
from apollo_api.platform.settings import get_settings

_URL = "/v1/intake/onboard"


def _put(audio_fixtures: Path, target: Path) -> Path:
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy(audio_fixtures / "base.mp3", target)
    return target


def _wait_state(
    client: TestClient, job_id: str, states: set[str], timeout: float = 10.0
) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        body: dict[str, Any] = client.get(f"/v1/jobs/{job_id}").json()
        if body["state"] in states:
            return body
        time.sleep(0.05)
    pytest.fail(f"job {job_id} did not reach {states} within {timeout}s")


def _preview(client: TestClient, *paths: Path | str) -> dict[str, Any]:
    response = client.post(_URL, json={"paths": [str(p) for p in paths]})
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def _import(client: TestClient, *paths: Path) -> dict[str, Any]:
    token = _preview(client, *paths)["planToken"]
    response = client.post(
        _URL,
        json={"paths": [str(p) for p in paths], "dryRun": False, "planToken": token},
    )
    assert response.status_code == 202, response.text
    job = _wait_state(client, response.json()["jobId"], {"succeeded", "failed"})
    assert job["state"] == "succeeded", job
    result: dict[str, Any] = job["result"]
    return result


def _tree(root: Path) -> list[str]:
    return sorted(
        p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file()
    )


def test_s8_5_1_1_preview(audio_fixtures: Path, tmp_path: Path) -> None:
    source = tmp_path / "outside" / "album"
    first = _put(audio_fixtures, source / "a.mp3")
    second = _put(audio_fixtures, source / "sub" / "b.mp3")
    (source / "notes.txt").write_text("notes")
    with TestClient(create_app(runner=FakeRunner())) as client:
        body = _preview(client, source)
        assert body["fileCount"] == 2
        assert body["totalSize"] == first.stat().st_size + second.stat().st_size
        assert body["truncated"] is False
        assert [f["path"] for f in body["files"]] == [
            str(first.resolve()),
            str(second.resolve()),
        ]
        assert len(body["planToken"]) == 64
    assert list(get_settings().inbox_path.iterdir()) == []


def test_s8_5_1_2_copies(audio_fixtures: Path, tmp_path: Path) -> None:
    source = tmp_path / "outside" / "album"
    _put(audio_fixtures, source / "a.mp3")
    _put(audio_fixtures, source / "sub" / "b.mp3")
    one = _put(audio_fixtures, tmp_path / "outside" / "x" / "same.mp3")
    two = _put(audio_fixtures, tmp_path / "outside" / "y" / "Same.mp3")

    def state() -> dict[str, tuple[bytes, int]]:
        return {
            name: ((source / name).read_bytes(), (source / name).stat().st_mtime_ns)
            for name in _tree(source)
        }

    before = state()
    with TestClient(create_app(runner=FakeRunner())) as client:
        result = _import(client, source)
        assert result == {"folder": "album", "copied": 2, "failed": []}
        inbox = get_settings().inbox_path
        assert [p.name for p in inbox.iterdir()] == ["album"]
        assert _tree(inbox / "album") == ["a.mp3", "sub/b.mp3"]
        for name, (content, _) in before.items():
            assert (inbox / "album" / name).read_bytes() == content
        assert state() == before
        assert _import(client, source)["folder"] == "album 2"
        result = _import(client, one, two)
        assert result == {"folder": "Import", "copied": 2, "failed": []}
        assert _tree(inbox / "Import") == ["Same 2.mp3", "same.mp3"]


def test_s8_5_1_3_refused(audio_fixtures: Path, tmp_path: Path) -> None:
    outside = tmp_path / "outside"
    song = _put(audio_fixtures, outside / "a.mp3")
    bare = tmp_path / "outside-bare"
    bare.mkdir()
    with TestClient(create_app(runner=FakeRunner())) as client:
        settings = get_settings()
        managed = [settings.library_root, settings.inbox_path, settings.trash_path]
        inside = [_put(audio_fixtures, root / "sub" / "in.mp3") for root in managed]
        refused = [path.parent for path in inside] + [settings.library_root.parent]
        upper = settings.library_root.with_name(settings.library_root.name.upper())
        if upper.exists():
            refused.append(upper)
        for path in refused:
            response = client.post(_URL, json={"paths": [str(path)]})
            assert response.status_code == 422, path
            assert response.json()["type"] == "/problems/invalid-source"

        for bad in (str(outside / "nope"), "relative/path"):
            response = client.post(_URL, json={"paths": [str(song), bad]})
            assert response.status_code == 422
            problem = response.json()
            assert problem["type"] == "/problems/validation-error"
            assert problem["errors"][0]["pointer"] == "/paths/1"
            assert bad in problem["errors"][0]["detail"]

        apply: dict[str, Any] = {"paths": [str(outside)], "dryRun": False}
        response = client.post(_URL, json=apply)
        assert response.status_code == 409
        assert response.json()["type"] == "/problems/plan-stale"
        apply["planToken"] = _preview(client, outside)["planToken"]
        _put(audio_fixtures, outside / "b.mp3")
        response = client.post(_URL, json=apply)
        assert response.status_code == 409
        assert response.json()["type"] == "/problems/plan-stale"

        empty = {
            "paths": [str(bare)],
            "dryRun": False,
            "planToken": _preview(client, bare)["planToken"],
        }
        assert client.post(_URL, json=empty).status_code == 422
        assert client.get("/v1/jobs").json()["items"] == []

        response = client.post("/v1/jobs", json={"type": "intake"})
        assert response.status_code == 422
        assert "its own route" in response.json()["detail"]


class _FakeContext:
    """A job context that records nothing and can cancel at a checkpoint."""

    def __init__(self, sources: list[Path], cancel_at: int | None = None) -> None:
        self.payload: dict[str, Any] = {
            "folder": "in",
            "files": [{"source": str(s), "target": s.name} for s in sources],
        }
        self.cancel_at = cancel_at
        self.checkpoints = 0

    async def progress(self, done: int, total: int, note: str | None = None) -> None:
        return None

    async def checkpoint(self) -> None:
        self.checkpoints += 1
        if self.checkpoints == self.cancel_at:
            raise JobCancelled


def test_s8_5_1_4_cancel(
    audio_fixtures: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from apollo_api.jobs.intake import intake
    from apollo_api.workflows import intake as workflow

    sources = [
        _put(audio_fixtures, tmp_path / "outside" / f"{name}.mp3") for name in "abc"
    ]
    settings = get_settings()
    prepare(settings)
    with pytest.raises(JobCancelled):
        asyncio.run(intake(cast(JobContext, _FakeContext(sources, cancel_at=2))))
    assert _tree(settings.inbox_path) == ["in/a.mp3"]

    copy2 = shutil.copy2

    def failing(source: Path, target: Path) -> object:
        if Path(source).name == "b.mp3":
            Path(target).write_bytes(b"part")
            raise OSError(28, "No space left on device")
        return copy2(source, target)

    monkeypatch.setattr(workflow.shutil, "copy2", failing)
    result = asyncio.run(intake(cast(JobContext, _FakeContext(sources))))
    assert result == {
        "folder": "in 2",
        "copied": 2,
        "failed": [{"path": str(sources[1]), "reason": "No space left on device"}],
    }
    assert _tree(settings.inbox_path / "in 2") == ["a.mp3", "c.mp3"]

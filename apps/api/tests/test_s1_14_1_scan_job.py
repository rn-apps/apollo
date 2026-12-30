"""S1.14.1: the scan job handler."""

from __future__ import annotations

import asyncio
import shutil
import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from rn_forge.sqlalchemy.jobs import JobContext

from apollo_api.app import create_app
from apollo_api.index.actor import open_library_actor
from apollo_api.platform.runtime import prepare
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

_TRACKS: Sequence[TrackSpec] = (
    {"title": "t1", "artist": "A", "album": "X", "genre": "Rock", "track": 1},
    {"title": "t2", "artist": "A", "album": "X", "genre": "Rock", "track": 2},
    {"title": "t3", "artist": "A", "album": "X", "genre": "Rock", "track": 3},
)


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


def _scan(client: TestClient, payload: dict[str, Any] | None = None) -> dict[str, Any]:
    body: dict[str, Any] = {"type": "scan"}
    if payload is not None:
        body["payload"] = payload
    response = client.post("/v1/jobs", json=body)
    assert response.status_code == 202
    return _wait_state(client, response.json()["jobId"], {"succeeded", "failed"})


def test_s1_14_1_1_scan_job_indexes_library(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    fixture_library(_TRACKS)
    with TestClient(create_app()) as client:
        job = _scan(client)
        assert job["state"] == "succeeded"
        assert job["result"] == {"added": 3}
        assert client.get("/v1/status").json()["tracks"] == 3


def test_s1_14_1_2_rescan_adds_nothing(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    fixture_library(_TRACKS)
    with TestClient(create_app()) as client:
        assert _scan(client)["result"] == {"added": 3}
        job = _scan(client)
        assert job["state"] == "succeeded"
        assert job["result"] == {"added": 0}
        assert client.get("/v1/status").json()["tracks"] == 3


def test_s1_14_1_3_progress_frames(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apollo_api.jobs import library as scan_module

    monkeypatch.setattr(scan_module, "SCAN_BATCH", 1)
    fixture_library(_TRACKS)
    settings = get_settings()
    prepare(settings)
    actor = open_library_actor(settings)
    calls: list[tuple[int, int, str | None]] = []

    class FakeContext:
        payload: dict[str, Any] = {}  # noqa: RUF012

        def __init__(self) -> None:
            self.resources = {"library": actor}

        async def progress(
            self, done: int, total: int, note: str | None = None
        ) -> None:
            calls.append((done, total, note))

        async def checkpoint(self) -> None:
            return None

    try:
        result = asyncio.run(scan_module.scan(cast(JobContext, FakeContext())))
    finally:
        actor.close()
    assert result == {"added": 3}
    assert calls == [
        (0, 3, "0 of 3"),
        (1, 3, "1 of 3"),
        (2, 3, "2 of 3"),
        (3, 3, "3 of 3"),
    ]


def test_s1_14_1_4_payload_root_ignored(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
    tmp_path: Path,
) -> None:
    root = fixture_library(_TRACKS)
    other = tmp_path / "other"
    other.mkdir()
    shutil.copy(next(root.rglob("*.mp3")), other / "o1.mp3")
    with TestClient(create_app()) as client:
        job = _scan(client, {"root": str(other)})
        assert job["state"] == "succeeded"
        assert job["result"] == {"added": 3}
        assert client.get("/v1/status").json()["tracks"] == 3


def test_s1_14_1_5_missing_root_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    missing = tmp_path / "nope"
    monkeypatch.setenv("APOLLO_LIBRARY_ROOT", str(missing))
    get_settings.cache_clear()
    with TestClient(create_app()) as client:
        job = _scan(client)
        assert job["state"] == "failed"
        assert str(missing) in job["error"]
    assert not missing.exists()


def test_s1_14_1_6_media_untouched(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)

    def snapshot() -> dict[Path, tuple[bytes, int]]:
        return {
            p: (p.read_bytes(), p.stat().st_mtime_ns)
            for p in root.rglob("*")
            if p.is_file()
        }

    before = snapshot()
    with TestClient(create_app()) as client:
        assert _scan(client)["state"] == "succeeded"
    assert snapshot() == before

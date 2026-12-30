"""S1.15.5: `APOLLO_LOG_*` settings and pykit's logs."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import re
import time
from collections.abc import Callable, Iterator, Mapping, Sequence
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from apollo_api.app import create_app
from apollo_api.jobs.worker import JOB_SPECS, JobSpec, JobType
from apollo_api.platform.settings import get_settings
from apollo_api.routes.events import event_frames
from apollo_api.routes.status import build_status
from tests.conftest import TrackSpec

_TRACKS: Sequence[TrackSpec] = (
    {"title": "t1", "artist": "A", "album": "X", "genre": "Rock", "track": 1},
)


def _reset_area_levels() -> None:
    # A later configuration does not unset an area's level, so one test's
    # variable would reach the next.
    for area in ("http", "sql", "jobs", "actor", "process", "client"):
        logging.getLogger(f"rn_forge.{area}").setLevel(logging.NOTSET)


@pytest.fixture(autouse=True)
def runtime_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("APOLLO_STATE_DIR", str(tmp_path / "state"))
    monkeypatch.setenv("APOLLO_LIBRARY_ROOT", str(tmp_path / "library"))
    for name in list(os.environ):
        if name.startswith("APOLLO_LOG_"):
            monkeypatch.delenv(name)
    get_settings.cache_clear()
    _reset_area_levels()
    yield
    _reset_area_levels()
    get_settings.cache_clear()


def _set(monkeypatch: pytest.MonkeyPatch, name: str, value: str) -> None:
    monkeypatch.setenv(name, value)
    get_settings.cache_clear()


def _log_text(tmp_path: Path) -> str:
    files = sorted((tmp_path / "state" / "logs").glob("apollo*"))
    return "".join(f.read_text() for f in files)


def _lines(text: str, *parts: str) -> list[str]:
    return [line for line in text.splitlines() if all(p in line for p in parts)]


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


def _scan(client: TestClient) -> dict[str, Any]:
    response = client.post("/v1/jobs", json={"type": "scan"})
    assert response.status_code == 202
    return _wait_state(client, response.json()["jobId"], {"succeeded", "failed"})


def test_s1_15_5_1_defaults(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def handler(ctx: Any) -> None:
        raise RuntimeError("kaboom")

    monkeypatch.setitem(JOB_SPECS, JobType.CHECK, JobSpec(handler, False))
    fixture_library(_TRACKS)
    with TestClient(create_app()) as client:
        assert client.get("/v1/jobs").status_code == 200
        assert _scan(client)["state"] == "succeeded"
        worker = client.app.state.jobs  # type: ignore[attr-defined]
        job_id = client.portal.call(worker.enqueue, "check", {})  # type: ignore[union-attr]
        assert _wait_state(client, job_id, {"succeeded", "failed"})["state"] == "failed"
    text = _log_text(tmp_path)
    assert _lines(text, "request.complete", "url.path=/v1/jobs ")
    assert _lines(text, "job.finished", "job_type=scan")
    assert _lines(text, "job.failed", "job_type=check")
    assert "RuntimeError: kaboom" in text
    assert "sql.statement" not in text


def test_s1_15_5_2_sql_toggle(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _set(monkeypatch, "APOLLO_LOG_SQL", "DEBUG")
    with TestClient(create_app()) as client:
        assert client.get("/v1/jobs/needle-7f3a").status_code == 404
    text = _log_text(tmp_path)
    assert _lines(text, "sql.statement")
    assert not _lines(text, "sql.", "needle-7f3a")


def test_s1_15_5_3_http_off(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _set(monkeypatch, "APOLLO_LOG_HTTP", "OFF")
    fixture_library(_TRACKS)
    with TestClient(create_app()) as client:
        assert _scan(client)["state"] == "succeeded"
    text = _log_text(tmp_path)
    assert _lines(text, "job.finished", "job_type=scan")
    assert "request.complete" not in text


def test_s1_15_5_4_event_stream_is_quiet(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _set(monkeypatch, "APOLLO_LOG_SQL", "DEBUG")
    application = create_app()

    async def read() -> None:
        calls = 0

        async def source() -> Mapping[str, Any]:
            nonlocal calls
            calls += 1
            return (await build_status(application)).model_dump(mode="json")

        async def consume() -> None:
            async for _ in event_frames(
                application.state.sessions, source, interval=0.05
            ):
                pass

        # An idle stream yields nothing, so the wait is on the source's calls.
        reader = asyncio.create_task(consume())
        try:
            async with asyncio.timeout(10):
                while calls < 4:
                    await asyncio.sleep(0.01)
        finally:
            reader.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await reader

    with TestClient(application) as client:
        before = len(_lines(_log_text(tmp_path), "sql.statement"))
        client.portal.call(read)  # type: ignore[union-attr]
        after = len(_lines(_log_text(tmp_path), "sql.statement"))
    # Start-up statements show that SQL logging is on.
    assert before > 0
    assert after == before


def test_s1_15_5_5_file_rotates(tmp_path: Path) -> None:
    for _ in range(2):
        with TestClient(create_app()):
            pass
    logs = tmp_path / "state" / "logs"
    assert [f.name for f in logs.iterdir()] == ["apollo.log"]
    assert _log_text(tmp_path).count("apollo started") == 2


def test_s1_15_5_6_one_trace_id(
    fixture_library: Callable[[Sequence[TrackSpec]], Path], tmp_path: Path
) -> None:
    fixture_library(_TRACKS)
    with TestClient(create_app()) as client:
        assert _scan(client)["state"] == "succeeded"
    text = _log_text(tmp_path)
    lines = [
        *_lines(text, "request.complete", "http.request.method=POST"),
        *_lines(text, "job.enqueued"),
        *_lines(text, "job.started"),
        *_lines(text, "job.finished"),
    ]
    assert len(lines) == 4
    ids = {
        match[1] for line in lines if (match := re.search(r"trace_id=(\w+|-)", line))
    }
    assert len(ids) == 1
    assert ids.isdisjoint({"0", "-"})

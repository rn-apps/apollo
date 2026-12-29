"""S1.6.1: apollo's handlers run on the kit's job worker."""

import time
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner
from rn_forge.sqlalchemy.jobs import Job, JobLog, JobState
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.apple.music import MusicApp
from apollo_api.jobs import worker as worker_module
from apollo_api.jobs.worker import JOB_SPECS, JobSpec, JobType, build_worker
from apollo_api.media.ytdlp import YtDlp
from apollo_api.platform.settings import get_settings

_TERMINAL = {JobState.SUCCEEDED, JobState.FAILED, JobState.CANCELLED}


async def _row(sessions: Any, job_id: str) -> Job:
    async with sessions() as session:
        return (await session.execute(select(Job).where(Job.id == job_id))).scalar_one()


async def _logs(sessions: Any, job_id: str) -> list[JobLog]:
    async with sessions() as session:
        result = await session.execute(select(JobLog).where(JobLog.job_id == job_id))
        return list(result.scalars())


def _wait_terminal(
    client: TestClient, sessions: Any, job_id: str, timeout: float = 5.0
) -> Job:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        row = client.portal.call(_row, sessions, job_id)  # type: ignore[union-attr]
        if row.state in _TERMINAL:
            return row
        time.sleep(0.05)
    pytest.fail(f"job {job_id} did not finish within {timeout}s")


def test_s1_6_1_1_handler_runs(monkeypatch: pytest.MonkeyPatch) -> None:
    async def handler(ctx: Any) -> dict[str, int]:
        await ctx.progress(1, 2, "half")
        await ctx.log("info", "hello")
        return {"n": 1}

    monkeypatch.setitem(JOB_SPECS, JobType.CHECK, JobSpec(handler, False))
    with TestClient(create_app()) as client:
        worker = client.app.state.jobs  # type: ignore[attr-defined]
        sessions = client.app.state.sessions  # type: ignore[attr-defined]
        job_id = client.portal.call(worker.enqueue, "check", {"a": 1})  # type: ignore[union-attr]
        row = _wait_terminal(client, sessions, job_id)
        logs = client.portal.call(_logs, sessions, job_id)  # type: ignore[union-attr]
    assert row.state == JobState.SUCCEEDED
    assert row.progress == 50
    assert row.progress_note == "half"
    assert row.result == {"n": 1}
    assert row.payload == {"a": 1}
    assert any(log.level == "info" and log.message == "hello" for log in logs)


def test_s1_6_1_2_invalidates_on_mutation(monkeypatch: pytest.MonkeyPatch) -> None:
    async def noop(ctx: Any) -> None:
        return None

    calls: list[int] = []
    monkeypatch.setitem(JOB_SPECS, JobType.SCAN, JobSpec(noop, True))
    monkeypatch.setitem(JOB_SPECS, JobType.CHECK, JobSpec(noop, False))
    monkeypatch.setattr(worker_module, "invalidate_all", lambda: calls.append(1))
    with TestClient(create_app()) as client:
        worker = client.app.state.jobs  # type: ignore[attr-defined]
        sessions = client.app.state.sessions  # type: ignore[attr-defined]
        check = client.portal.call(worker.enqueue, "check", {})  # type: ignore[union-attr]
        _wait_terminal(client, sessions, check)
        scan = client.portal.call(worker.enqueue, "scan", {})  # type: ignore[union-attr]
        _wait_terminal(client, sessions, scan)
        deadline = time.monotonic() + 5.0
        while not calls and time.monotonic() < deadline:
            time.sleep(0.05)
    assert len(calls) == 1


def test_s1_6_1_3_settings_wired(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict[str, Any] = {}

    def recorder(*args: Any, **kwargs: Any) -> object:
        seen["args"] = args
        seen["kwargs"] = kwargs
        return object()

    monkeypatch.setenv("APOLLO_JOB_HISTORY_LIMIT", "7")
    get_settings.cache_clear()
    monkeypatch.setattr(worker_module, "JobWorker", recorder)
    library = object()
    sessions = object()
    build_worker(cast(Any, sessions), cast(Any, library), get_settings(), FakeRunner())
    kwargs = seen["kwargs"]
    assert kwargs["leftover_pending"] == "hold"
    assert kwargs["max_workers"] == 4
    assert kwargs["history_limit"] == 7
    resources = kwargs["resources"]
    assert isinstance(resources.pop("music"), MusicApp)
    assert isinstance(resources.pop("ytdlp"), YtDlp)
    assert resources.pop("runner") is not None
    assert resources == {"library": library, "sessions": sessions}

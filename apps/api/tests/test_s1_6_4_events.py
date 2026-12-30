"""S1.6.4: the event stream."""

import asyncio
import inspect
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from rn_forge.commons.fs.documents import JsonUtils
from rn_forge.sqlalchemy.jobs import Job, JobState
from rn_forge.sqlalchemy.migrate import run_migrations
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.migrations import SCRIPT_LOCATION
from apollo_api.platform.db import open_database
from apollo_api.routes.events import event_frames, stream_events

STATUS = {"worker": {"state": "running", "held": 0}}
INTERVAL = 0.05


async def _status() -> dict[str, Any]:
    return STATUS


def _job(state: JobState, minute: int) -> Job:
    return Job(
        type="check",
        state=state,
        payload={},
        created_at=datetime(2026, 1, 1, 0, minute, tzinfo=UTC),
    )


def _run(
    tmp_path: Path,
    body: Callable[[async_sessionmaker[AsyncSession]], Awaitable[None]],
) -> None:
    path = tmp_path / "a.db"
    run_migrations(SCRIPT_LOCATION, f"sqlite+aiosqlite:///{path}")

    async def main() -> None:
        engine, sessions = open_database(path)
        try:
            await body(sessions)
        finally:
            await engine.dispose()

    asyncio.run(main())


def test_s1_6_4_1_connect_seeds(tmp_path: Path) -> None:
    async def body(sessions: async_sessionmaker[AsyncSession]) -> None:
        running, done = _job(JobState.RUNNING, 1), _job(JobState.SUCCEEDED, 2)
        async with sessions() as db:
            db.add_all([running, done])
            await db.commit()
            running_id = running.id
        gen = event_frames(sessions, _status, interval=INTERVAL)
        first = await anext(gen)
        second = await anext(gen)
        await gen.aclose()
        assert first.event == "job"
        data = JsonUtils.load(first.data)
        assert data["id"] == running_id
        assert data["state"] == "running"
        assert "progressNote" in data
        assert second.event == "status"
        assert JsonUtils.load(second.data) == STATUS
        assert first.id == second.id == "1"

    _run(tmp_path, body)


def test_s1_6_4_2_progress_frames(tmp_path: Path) -> None:
    async def body(sessions: async_sessionmaker[AsyncSession]) -> None:
        running = _job(JobState.RUNNING, 1)
        async with sessions() as db:
            db.add(running)
            await db.commit()
            running_id = running.id
        gen = event_frames(sessions, _status, interval=INTERVAL)
        assert (await anext(gen)).event == "job"
        assert (await anext(gen)).event == "status"
        async with sessions() as db:
            await db.execute(
                update(Job).where(Job.id == running_id).values(progress=30)
            )
            await db.commit()
        frame = await anext(gen)
        assert frame.event == "job"
        assert JsonUtils.load(frame.data)["progress"] == 30
        assert int(frame.id) > 1
        with pytest.raises(TimeoutError):
            await asyncio.wait_for(anext(gen), timeout=0.3)
        await gen.aclose()

    _run(tmp_path, body)


def test_s1_6_4_3_no_replay(tmp_path: Path) -> None:
    async def body(sessions: async_sessionmaker[AsyncSession]) -> None:
        running = _job(JobState.RUNNING, 1)
        async with sessions() as db:
            db.add(running)
            await db.commit()
            running_id = running.id
            await db.execute(
                update(Job).where(Job.id == running_id).values(progress=30)
            )
            await db.commit()
        seen = []
        for _ in range(2):
            gen = event_frames(sessions, _status, interval=INTERVAL)
            frames = [await anext(gen), await anext(gen)]
            await gen.aclose()
            seen.append([(f.event, f.id, f.data) for f in frames])
        assert seen[0] == seen[1]

    _run(tmp_path, body)
    assert list(inspect.signature(stream_events).parameters) == ["request"]

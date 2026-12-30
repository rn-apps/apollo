"""S1.15.2: each batch logs its outcome."""

import asyncio
import logging
import time
from collections.abc import Callable, Iterator, Sequence
from functools import partial
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner
from rn_forge.sqlalchemy.migrate import run_migrations

from apollo_api.app import create_app
from apollo_api.index.actor import LibraryActor, open_library_actor
from apollo_api.index.mutations import write_tags
from apollo_api.index.scan import scan_paths
from apollo_api.migrations import SCRIPT_LOCATION
from apollo_api.platform.db import open_database
from apollo_api.platform.models import AuditOp
from apollo_api.platform.runtime import prepare
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.audit import AuditBatch, undo
from tests.conftest import TrackSpec

type Fixture = Callable[[Sequence[TrackSpec]], Path]

_THREE: list[TrackSpec] = [
    {"title": title, "artist": "Z", "album": "A", "genre": "Rock"}
    for title in ("t0", "t1", "t2")
]


class _Stop(BaseException):
    pass


@pytest.fixture
def actor() -> Iterator[LibraryActor]:
    settings = get_settings()
    prepare(settings)
    library_actor = open_library_actor(settings)
    try:
        yield library_actor
    finally:
        library_actor.close()


def _database(tmp_path: Path) -> Path:
    path = tmp_path / "apollo.db"
    run_migrations(SCRIPT_LOCATION, f"sqlite+aiosqlite:///{path}")
    return path


def _records(caplog: pytest.LogCaptureFixture, prefix: str) -> list[logging.LogRecord]:
    return [
        r
        for r in caplog.records
        if r.name == "apollo.audit" and r.getMessage().startswith(prefix)
    ]


def _wait(client: TestClient, job_id: str) -> dict[str, Any]:
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        body: dict[str, Any] = client.get(f"/v1/jobs/{job_id}").json()
        if body["state"] in {"succeeded", "failed", "cancelled"}:
            return body
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish")


def test_s1_15_2_1_batch_summary(
    fixture_library: Fixture,
    configured_env: dict[str, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    root = fixture_library(_THREE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        items = client.get("/v1/tracks").json()["items"]
        ids = {i["title"]: i["id"] for i in items}

        def fail_one(lib: Any, item_id: int, changes: Any) -> None:
            if item_id == ids["t1"]:
                raise OSError("disk")
            write_tags(lib, item_id, changes)

        monkeypatch.setattr("apollo_api.workflows.edit_apply.write_tags", fail_one)
        body = {
            "ids": list(ids.values()),
            "operations": [{"op": "set", "field": "artist", "value": "Y"}],
        }
        plan = client.post("/v1/tracks/bulk-edit", json=body).json()
        response = client.post(
            "/v1/tracks/bulk-edit",
            json={**body, "dryRun": False, "planToken": plan["planToken"]},
        )
        assert response.status_code == 202, response.text
        job_id = response.json()["jobId"]
        job = _wait(client, job_id)
        assert job["state"] == "succeeded", job
    logs = sorted((configured_env["state"] / "logs").glob("apollo*"))
    lines = [
        line
        for f in logs
        for line in f.read_text().splitlines()
        if "audit batch finished" in line
    ]
    assert len(lines) == 1
    line = lines[0]
    assert "WARNING" in line
    assert f"batch={job['result']['batchId']} " in line
    assert f"job={job_id} " in line
    assert "done=2 " in line
    assert "failed=1" in line


def test_s1_15_2_1b_clean_batch_is_info(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="apollo.audit")
    path = _database(tmp_path)

    async def run() -> str:
        engine, sessions = open_database(path)
        try:
            async with AuditBatch(sessions) as batch:
                for _ in range(2):
                    async with batch.step(AuditOp.TAG_WRITE):
                        pass
            return batch.id
        finally:
            await engine.dispose()

    batch_id = asyncio.run(run())
    records = _records(caplog, "audit batch finished")
    assert len(records) == 1
    assert records[0].levelno == logging.INFO
    message = records[0].getMessage()
    assert message == (
        f"audit batch finished | batch={batch_id} | job=None | done=2 | failed=0"
    )


def test_s1_15_2_2_undo_summary(
    tmp_path: Path,
    actor: LibraryActor,
    fixture_library: Fixture,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.INFO, logger="apollo.audit")
    path = _database(tmp_path)
    root = fixture_library(_THREE)
    asyncio.run(actor.run(lambda lib: scan_paths(lib, root)))
    item_ids: list[int] = asyncio.run(
        actor.run(lambda lib: sorted(i.id for i in lib.items()))
    )
    settings = get_settings()

    def fail_one(lib: Any, item_id: int, changes: Any) -> None:
        if item_id == item_ids[1]:
            raise OSError("disk")
        write_tags(lib, item_id, changes)

    async def tag_write(batch: AuditBatch, item_id: int) -> str:
        async with batch.step(
            AuditOp.TAG_WRITE,
            item_id=item_id,
            tags_before={"title": "Old"},
            tags_after={"title": "New"},
        ) as step:
            await actor.run(
                partial(write_tags, item_id=item_id, changes={"title": "New"})
            )
        return step.id

    async def run() -> None:
        engine, sessions = open_database(path)
        try:
            async with AuditBatch(sessions) as batch:
                ids = [await tag_write(batch, item_id) for item_id in item_ids]
            monkeypatch.setattr("apollo_api.workflows.audit.write_tags", fail_one)
            result = await undo(
                batch.id,
                sessions=sessions,
                library=actor,
                settings=settings,
                skip={ids[0]},
            )
            records = _records(caplog, "undo finished")
            assert len(records) == 1
            assert records[0].levelno == logging.WARNING
            assert records[0].getMessage() == (
                f"undo finished | batch={result.batch_id} | reverts={batch.id}"
                " | job=None | undone=1 | failed=1 | skipped=1"
            )
            assert not [
                r
                for r in _records(caplog, "audit batch finished")
                if result.batch_id in r.getMessage()
            ]

            # Skipped and failed entries stay undoable, so use a clean batch.
            async with AuditBatch(sessions) as clean:
                await tag_write(clean, item_ids[2])
            for _ in range(2):
                await undo(
                    clean.id, sessions=sessions, library=actor, settings=settings
                )
            assert len(_records(caplog, "undo finished")) == 2
        finally:
            await engine.dispose()

    asyncio.run(run())


def test_s1_15_2_3_interrupted_batch(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="apollo.audit")
    path = _database(tmp_path)

    async def interrupt(batch: AuditBatch) -> None:
        async with batch:
            async with batch.step(AuditOp.TAG_WRITE):
                pass
            async with batch.step(AuditOp.TAG_WRITE):
                raise _Stop

    async def run(**options: bool) -> str:
        engine, sessions = open_database(path)
        try:
            batch = AuditBatch(sessions, **options)
            with pytest.raises(_Stop):
                await interrupt(batch)
            return batch.id
        finally:
            await engine.dispose()

    for options in ({}, {"quiet": True}):
        caplog.clear()
        batch_id = asyncio.run(run(**options))
        records = _records(caplog, "audit batch finished")
        assert len(records) == 1
        assert records[0].levelno == logging.WARNING
        assert records[0].getMessage() == (
            f"audit batch finished | batch={batch_id} | job=None | done=1 | failed=1"
        )


def test_s1_15_2_4_empty_batch_is_silent(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="apollo.audit")
    path = _database(tmp_path)

    async def run() -> None:
        engine, sessions = open_database(path)
        try:
            async with AuditBatch(sessions):
                pass
        finally:
            await engine.dispose()

    asyncio.run(run())
    assert not [r for r in caplog.records if r.name == "apollo.audit"]

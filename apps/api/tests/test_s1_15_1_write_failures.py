"""S1.15.1: a failed write logs its cause."""

import asyncio
import logging
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner
from rn_forge.sqlalchemy.migrate import run_migrations
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.migrations import SCRIPT_LOCATION
from apollo_api.platform.db import open_database
from apollo_api.platform.models import AuditEntry, AuditOp, AuditState
from apollo_api.workflows.audit import AuditBatch, UndoRefusedError
from tests.conftest import TrackSpec

_ONE: list[TrackSpec] = [{"title": "One", "artist": "A", "album": "X", "genre": "Rock"}]


def _failed_step(
    tmp_path: Path, exc: Exception, **columns: Any
) -> tuple[str, str, AuditEntry]:
    """Run one step that raises `exc`; return the batch id, entry id and entry."""
    path = tmp_path / "apollo.db"
    run_migrations(SCRIPT_LOCATION, f"sqlite+aiosqlite:///{path}")

    async def run() -> tuple[str, str, AuditEntry]:
        engine, sessions = open_database(path)
        try:
            batch = AuditBatch(sessions)
            async with batch, batch.step(AuditOp.TAG_WRITE, **columns) as step:
                raise exc
            async with sessions() as session:
                entry = (
                    await session.execute(
                        select(AuditEntry).where(AuditEntry.id == step.id)
                    )
                ).scalar_one()
            return batch.id, step.id, entry
        finally:
            await engine.dispose()

    return asyncio.run(run())


def _audit_records(caplog: pytest.LogCaptureFixture) -> list[logging.LogRecord]:
    return [r for r in caplog.records if r.name == "apollo.audit"]


def test_s1_15_1_1_failed_step_logs_traceback(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.ERROR, logger="apollo.audit")
    boom = OSError("disk")
    batch_id, entry_id, entry = _failed_step(
        tmp_path, boom, item_id=7, path_before="/m/a.mp3"
    )
    records = _audit_records(caplog)
    assert len(records) == 1
    record = records[0]
    assert record.levelno == logging.ERROR
    assert record.exc_info is not None
    assert record.exc_info[1] is boom
    message = record.getMessage()
    for part in (batch_id, entry_id, "track=7", "tag_write", "/m/a.mp3"):
        assert part in message
    assert entry.state == AuditState.FAILED
    assert entry.error == "disk"


def test_s1_15_1_2_patch_failure_logged(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
    configured_env: dict[str, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail(*args: Any, **kwargs: Any) -> None:
        raise OSError("disk")

    monkeypatch.setattr("apollo_api.workflows.edit_apply.write_tags", fail)
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        track_id = client.get("/v1/tracks").json()["items"][0]["id"]
        url = f"/v1/tracks/{track_id}"
        changes = {"artist": "New"}
        plan = client.patch(url, json={"changes": changes}).json()
        response = client.patch(
            url,
            json={"changes": changes, "dryRun": False, "planToken": plan["planToken"]},
        )
        assert response.status_code == 500
        assert response.json()["type"] == "/problems/write-failed"
        assert "disk" not in response.text

        async def read() -> list[AuditEntry]:
            async with app.state.sessions() as session:
                return list((await session.execute(select(AuditEntry))).scalars())

        entries: list[AuditEntry] = client.portal.call(read)  # type: ignore[union-attr]
    logs = sorted((configured_env["state"] / "logs").glob("apollo*"))
    assert "OSError: disk" in "".join(f.read_text() for f in logs)
    assert len(entries) == 1
    assert entries[0].state == AuditState.FAILED
    assert entries[0].error == "disk"


def test_s1_15_1_3_refusal_is_not_an_error(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.WARNING, logger="apollo.audit")
    _, _, entry = _failed_step(tmp_path, UndoRefusedError("not this one"))
    records = [
        r for r in _audit_records(caplog) if "audit step refused" in r.getMessage()
    ]
    assert len(records) == 1
    record = records[0]
    assert record.levelno == logging.WARNING
    assert not record.exc_info
    assert "not this one" in record.getMessage()
    assert entry.state == AuditState.FAILED
    assert entry.error == "not this one"

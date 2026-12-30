"""S1.8.1: audit batch, trash store and the root-bounded move helper."""

import asyncio
from pathlib import Path
from typing import Any

import pytest
from rn_forge.commons import AppException
from rn_forge.sqlalchemy.migrate import run_migrations
from sqlalchemy import select

from apollo_api.media.files import move_within
from apollo_api.media.trash import put
from apollo_api.migrations import SCRIPT_LOCATION
from apollo_api.platform.db import open_database
from apollo_api.platform.models import AuditEntry, AuditOp, AuditState
from apollo_api.workflows.audit import AuditBatch


async def _entry(sessions: Any, entry_id: str) -> AuditEntry:
    async with sessions() as session:
        return (
            await session.execute(select(AuditEntry).where(AuditEntry.id == entry_id))
        ).scalar_one()


def test_s1_8_1_1_entry_before_act(tmp_path: Path) -> None:
    path = tmp_path / "apollo.db"
    run_migrations(SCRIPT_LOCATION, f"sqlite+aiosqlite:///{path}")

    class Stop(BaseException):
        pass

    async def run() -> None:
        engine, sessions = open_database(path)
        try:
            seen: list[AuditState] = []
            async with AuditBatch(sessions) as batch:
                async with batch.step(AuditOp.TAG_WRITE) as one:
                    seen.append((await _entry(sessions, one.id)).state)
                async with batch.step(AuditOp.TAG_WRITE) as two:
                    raise RuntimeError("boom")
                async with batch.step(AuditOp.FILE_MOVE) as three:
                    three.updates["path_after"] = "/x"
            assert seen == [AuditState.PENDING]
            e1 = await _entry(sessions, one.id)
            e2 = await _entry(sessions, two.id)
            e3 = await _entry(sessions, three.id)
            assert e1.state == AuditState.DONE
            assert e2.state == AuditState.FAILED and e2.error == "boom"
            assert e3.state == AuditState.DONE and e3.path_after == "/x"
            assert batch.failed == [two.id]
            assert {e1.batch_id, e2.batch_id, e3.batch_id} == {batch.id}

            second = AuditBatch(sessions)
            with pytest.raises(Stop):
                async with second, second.step(AuditOp.TAG_WRITE) as step:
                    raise Stop
            e4 = await _entry(sessions, step.id)
            assert e4.state == AuditState.FAILED
            assert e4.error == "batch ended before the step completed"
        finally:
            await engine.dispose()

    asyncio.run(run())


def test_s1_8_1_2_trash_moves_never_deletes(tmp_path: Path) -> None:
    root = tmp_path / "lib"
    trash = tmp_path / "trash"
    source = root / "a/b/x.mp3"
    source.parent.mkdir(parents=True)
    source.write_bytes(b"one")
    moved = put(source, "b1", root=root, trash=trash)
    assert moved == trash / "b1/a/b/x.mp3"
    assert moved.read_bytes() == b"one"
    assert not source.exists()
    source.write_bytes(b"two")
    with pytest.raises(FileExistsError):
        put(source, "b1", root=root, trash=trash)
    assert source.read_bytes() == b"two"
    assert moved.read_bytes() == b"one"


def test_s1_8_1_3_outside_root_refused(tmp_path: Path) -> None:
    root = tmp_path / "lib"
    root.mkdir()
    (root / "x.mp3").write_bytes(b"x")
    with pytest.raises(AppException):
        move_within(root / "x.mp3", tmp_path / "out/y.mp3", root=root)
    assert (root / "x.mp3").exists()
    assert not (tmp_path / "out").exists()
    outside = tmp_path / "z.mp3"
    outside.write_bytes(b"z")
    with pytest.raises(AppException):
        move_within(outside, root / "z.mp3", root=root)
    assert outside.exists()
    assert not (root / "z.mp3").exists()
    nested = root / "a/b/x.mp3"
    nested.parent.mkdir(parents=True)
    nested.write_bytes(b"n")
    result = move_within(nested, root / "c/x.mp3", root=root)
    assert result == root / "c/x.mp3"
    assert result.read_bytes() == b"n"
    assert not (root / "a").exists()

"""S14.5.1: the prune and empty-trash API."""

import os
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner
from rn_forge.sqlalchemy.jobs import Job, JobState
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.media.trash import TrashFile, delete_trashed
from apollo_api.platform.models import AuditEntry, AuditOp, AuditState, new_id, utcnow
from apollo_api.platform.settings import get_settings

_PRUNE = "/v1/maintenance/history/prune"
_EMPTY = "/v1/maintenance/trash/empty"


@contextmanager
def _api() -> Iterator[tuple[TestClient, Any]]:
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        yield client, app


def _file(batch: str, name: str, data: bytes = b"x") -> Path:
    path = get_settings().trash_path / batch / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def _entry(
    client: TestClient,
    app: Any,
    batch: str,
    *,
    days: int,
    backup: Path | str | None = None,
    state: AuditState = AuditState.DONE,
) -> None:
    async def write() -> None:
        async with app.state.sessions() as session:
            session.add(
                AuditEntry(
                    batch_id=batch,
                    op=AuditOp.ITEM_REMOVE,
                    state=state,
                    backup_path=None if backup is None else str(backup),
                    created_at=utcnow() - timedelta(days=days),
                )
            )
            await session.commit()

    client.portal.call(write)  # type: ignore[union-attr]


def _entries(client: TestClient, app: Any) -> list[AuditEntry]:
    async def read() -> list[AuditEntry]:
        async with app.state.sessions() as session:
            return list((await session.execute(select(AuditEntry))).scalars())

    return client.portal.call(read)  # type: ignore[union-attr]


def _batches(client: TestClient, app: Any) -> set[str]:
    return {entry.batch_id for entry in _entries(client, app)}


def _preview(client: TestClient, url: str, **body: Any) -> dict[str, Any]:
    response = client.post(url, json=body)
    assert response.status_code == 200, response.text
    return response.json()


def _apply(client: TestClient, url: str, **body: Any) -> dict[str, Any]:
    token = _preview(client, url, **body)["planToken"]
    return _preview(client, url, dryRun=False, planToken=token, **body)


def _files() -> set[Path]:
    trash = get_settings().trash_path
    return {p for p in trash.rglob("*") if p.is_file()}


def test_s14_5_1_1_prune_preview() -> None:
    old, new = new_id(), new_id()
    with _api() as (client, app):
        first = _file(old, "a/one.mp3", b"12345")
        second = _file(old, "two.mp3", b"123")
        kept = _file(new, "three.mp3")
        _entry(client, app, old, days=100, backup=first)
        _entry(client, app, old, days=95, backup=second)
        _entry(client, app, new, days=1, backup=kept)

        plan = _preview(client, _PRUNE)

        assert plan["affected"] == 1
        assert plan["truncated"] is False
        assert plan["refusals"] == []
        [item] = plan["items"]
        assert item["id"] == 0
        assert item["path"].endswith(f" · {old[:8]}")
        assert item["before"] == {"entries": 2, "backups": 2, "bytes": 8}
        assert item["after"] == {"entries": None, "backups": None, "bytes": None}
        assert _files() == {first, second, kept}
        assert len(_entries(client, app)) == 3
        assert _preview(client, _PRUNE, olderThanDays=200)["affected"] == 0


def test_s14_5_1_2_prune() -> None:
    old, new = new_id(), new_id()
    with _api() as (client, app):
        gone = _file(old, "a/one.mp3", b"12345")
        kept = _file(new, "two.mp3")
        _entry(client, app, old, days=100, backup=gone)
        _entry(client, app, new, days=1, backup=kept)

        done = _apply(client, _PRUNE)

        assert (done["files"], done["bytes"], done["failed"]) == (1, 5, 0)
        assert _files() == {kept}
        assert not (get_settings().trash_path / old).exists()
        assert _batches(client, app) == {new, done["batchId"]}
        [record] = [e for e in _entries(client, app) if e.batch_id == done["batchId"]]
        assert record.op == AuditOp.PRUNE
        assert record.state == AuditState.DONE
        assert record.tags_after == {
            "olderThanDays": 90,
            "batches": 1,
            "entries": 1,
            "files": 1,
            "bytes": 5,
        }


def test_s14_5_1_3_shared_backup() -> None:
    old, new = new_id(), new_id()
    with _api() as (client, app):
        absolute = _file(old, "absolute.mp3")
        relative = _file(old, "relative.mp3")
        gone = _file(old, "gone.mp3")
        for path in (absolute, relative, gone):
            _entry(client, app, old, days=100, backup=path)
        _entry(client, app, new, days=1, backup=absolute)
        _entry(client, app, new, days=1, backup=os.path.relpath(relative))

        done = _apply(client, _PRUNE)

        assert done["files"] == 1
        assert _files() == {absolute, relative}


def test_s14_5_1_4_unfinished() -> None:
    failed, pending, old = new_id(), new_id(), new_id()
    with _api() as (client, app):
        folders: set[Path] = set()
        for batch, state in (
            (failed, AuditState.FAILED),
            (pending, AuditState.PENDING),
        ):
            recorded = _file(batch, "recorded.mp3")
            folders |= {recorded, _file(batch, "unrecorded.mp3")}
            _entry(client, app, batch, days=100, backup=recorded)
            _entry(client, app, batch, days=100, state=state)
        _entry(client, app, old, days=100, backup=_file(old, "gone.mp3"))
        _file(new_id(), "orphan.mp3")

        plan = _preview(client, _PRUNE)

        assert plan["affected"] == 1
        assert {(r["code"], r["message"]) for r in plan["refusals"]} == {
            ("unfinished", f"batch {b[:8]} did not finish cleanly; it is kept")
            for b in (failed, pending)
        }
        _apply(client, _PRUNE)
        _apply(client, _EMPTY)
        assert _files() == folders
        assert {failed, pending} <= _batches(client, app)


def test_s14_5_1_5_empty() -> None:
    done_batch, failed, pending, orphaned = new_id(), new_id(), new_id(), new_id()
    with _api() as (client, app):
        referenced = _file(done_batch, "A/Song.mp3")
        recorded = get_settings().trash_path / done_batch / "a/SONG.MP3"
        _entry(client, app, done_batch, days=1, backup=recorded)
        protected: set[Path] = {referenced}
        for batch, state in (
            (failed, AuditState.FAILED),
            (pending, AuditState.PENDING),
        ):
            protected.add(_file(batch, "unrecorded.mp3"))
            _entry(client, app, batch, days=1, state=state)
        # A folder in the library that looks like the trash.
        nested = _file(done_batch, f"trash/{new_id()}/song.mp3")
        _entry(client, app, done_batch, days=1, backup=nested)
        protected.add(nested)
        _file(done_batch, "unreferenced.mp3", b"123")
        _file(orphaned, "artwork/cover-1", b"12")

        plan = _preview(client, _EMPTY)

        assert plan["affected"] == 2
        assert {(i["path"], i["before"]["bytes"]) for i in plan["items"]} == {
            (f"{done_batch}/unreferenced.mp3", 3),
            (f"{orphaned}/artwork/cover-1", 2),
        }
        assert all(i["after"] == {"bytes": None} for i in plan["items"])
        done = _apply(client, _EMPTY)

        assert (done["files"], done["bytes"], done["failed"]) == (2, 5, 0)
        assert _files() == protected
        [record] = [e for e in _entries(client, app) if e.batch_id == done["batchId"]]
        assert record.op == AuditOp.EMPTY_TRASH
        assert record.state == AuditState.DONE
        assert record.tags_after == {"files": 2, "bytes": 5}


def test_s14_5_1_6_symlinks(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    outside = tmp_path / "outside"
    (outside / "folder").mkdir(parents=True)
    (outside / "file.mp3").write_bytes(b"x")
    (outside / "folder" / "inner.mp3").write_bytes(b"x")
    trash = get_settings().trash_path
    folder = trash / new_id()
    folder.mkdir(parents=True)
    (folder / "file-link").symlink_to(outside / "file.mp3")
    (folder / "folder-link").symlink_to(outside / "folder", target_is_directory=True)

    with _api() as (client, _):
        plan = _preview(client, _EMPTY)
        assert plan["affected"] == 2
        assert _apply(client, _EMPTY)["failed"] == 0
    assert not folder.exists()
    assert (outside / "file.mp3").exists()
    assert (outside / "folder" / "inner.mp3").exists()

    # A parent that leads outside the trash is never deleted through.
    (trash / "way-out").symlink_to(outside, target_is_directory=True)
    through = TrashFile("way-out/file.mp3", trash.resolve() / "way-out/file.mp3", 1, 0)
    with pytest.raises(ValueError):
        delete_trashed(through, trash=trash)
    assert (outside / "file.mp3").exists()
    (trash / "way-out").unlink()

    def refused() -> None:
        with _api() as (client, _):
            for url in (_PRUNE, _EMPTY):
                for body in ({}, {"dryRun": False, "planToken": "x"}):
                    response = client.post(url, json=body)
                    assert response.status_code == 409, response.text
                    assert "trash" in response.json()["detail"]

    # The library inside the trash, then around it.
    for library in (trash / "library", trash.parent):
        monkeypatch.setenv("APOLLO_LIBRARY_ROOT", str(library))
        get_settings.cache_clear()
        refused()
    monkeypatch.setenv("APOLLO_LIBRARY_ROOT", str(tmp_path / "library"))
    get_settings.cache_clear()

    trash.rename(tmp_path / "real-trash")
    trash.symlink_to(tmp_path / "real-trash", target_is_directory=True)
    refused()


def test_s14_5_1_7_refused() -> None:
    old = new_id()
    with _api() as (client, app):
        for url, message in (
            (_PRUNE, "nothing to prune"),
            (_EMPTY, "the trash has nothing to remove"),
        ):
            token = _preview(client, url)["planToken"]
            response = client.post(url, json={"dryRun": False, "planToken": token})
            assert response.status_code == 422, response.text
            assert response.json()["detail"] == message

        _entry(client, app, old, days=100, backup=_file(old, "one.mp3"))
        _file(new_id(), "orphan.mp3")
        tokens = {url: _preview(client, url)["planToken"] for url in (_PRUNE, _EMPTY)}
        files = _files()
        for url in (_PRUNE, _EMPTY):
            for body in ({"dryRun": False}, {"dryRun": False, "planToken": "stale"}):
                assert client.post(url, json=body).status_code == 409

        async def run_job() -> None:
            async with app.state.sessions() as session:
                session.add(
                    Job(
                        id=new_id(),
                        type="bulk_edit",
                        state=JobState.RUNNING,
                        payload={},
                    )
                )
                await session.commit()

        client.portal.call(run_job)  # type: ignore[union-attr]
        for url, token in tokens.items():
            response = client.post(url, json={"dryRun": False, "planToken": token})
            assert response.status_code == 409, response.text
            assert response.json()["detail"] == (
                "a job is running; try again when it has finished"
            )
        assert _files() == files
        assert len(_entries(client, app)) == 1


def test_s14_5_1_8_not_undoable() -> None:
    old = new_id()
    with _api() as (client, app):
        _entry(client, app, old, days=100, backup=_file(old, "one.mp3"))
        _file(new_id(), "orphan.mp3")
        batches = [_apply(client, url)["batchId"] for url in (_PRUNE, _EMPTY)]
        counts = {
            row["batchId"]: row["undoableCount"]
            for row in client.get("/v1/audit/batches").json()["items"]
        }
        for batch in batches:
            response = client.post(f"/v1/audit/batches/{batch}/undo", json={})
            assert response.status_code == 200, response.text
            [refusal] = response.json()["refusals"]
            assert refusal["code"] == "not-undoable"
            assert refusal["message"] == (
                "Pruned history and emptied trash cannot be restored"
            )
            assert counts[batch] == 0

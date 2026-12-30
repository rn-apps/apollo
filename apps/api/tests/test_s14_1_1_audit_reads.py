"""S14.1.1: the audit read API."""

from collections.abc import Callable, Sequence
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner
from rn_forge.sqlalchemy.jobs import Job, JobState
from sqlalchemy import func, select

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.platform.models import AuditEntry, AuditOp, utcnow
from apollo_api.workflows.audit import AuditBatch
from tests.conftest import TrackSpec

_ONE: list[TrackSpec] = [{"title": "One", "artist": "A", "album": "X", "genre": "Rock"}]


def _seed(
    client: TestClient,
    app: Any,
    steps: Sequence[tuple[AuditOp, dict[str, Any]]],
    *,
    job_id: str | None = None,
) -> str:
    """Record one batch of completed steps; a step with `fail` in it fails."""

    async def write() -> str:
        async with AuditBatch(app.state.sessions, job_id=job_id) as batch:
            for op, fields in steps:
                values = dict(fields)
                fail = values.pop("fail", False)
                async with batch.step(op, **values):
                    if fail:
                        raise OSError("boom")
        return batch.id

    return client.portal.call(write)  # type: ignore[union-attr]


def _add_job(client: TestClient, app: Any, job_id: str) -> None:
    async def write() -> None:
        async with app.state.sessions() as session:
            session.add(
                Job(
                    id=job_id,
                    type="bulk_edit",
                    state=JobState.SUCCEEDED,
                    payload={},
                    progress_note="2 of 2",
                )
            )
            await session.commit()

    client.portal.call(write)  # type: ignore[union-attr]


def _mark_undone(client: TestClient, app: Any, batch_id: str, path: str) -> None:
    async def write() -> None:
        async with app.state.sessions() as session:
            query = select(AuditEntry).where(
                AuditEntry.batch_id == batch_id, AuditEntry.path_after == path
            )
            (await session.execute(query)).scalar_one().undone_at = utcnow()
            await session.commit()

    client.portal.call(write)  # type: ignore[union-attr]


def _entry_count(client: TestClient, app: Any) -> int:
    async def read() -> int:
        async with app.state.sessions() as session:
            query = select(func.count()).select_from(AuditEntry)
            return (await session.execute(query)).scalar_one()

    return client.portal.call(read)  # type: ignore[union-attr]


def _walk(client: TestClient, url: str, **params: Any) -> list[list[dict[str, Any]]]:
    pages: list[list[dict[str, Any]]] = []
    token: str | None = None
    while True:
        query = params if token is None else {**params, "pageToken": token}
        response = client.get(url, params=query)
        assert response.status_code == 200
        body = response.json()
        pages.append(body["items"])
        token = body["nextPageToken"]
        if token is None:
            return pages


def test_s14_1_1_1_entries() -> None:
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        first = _seed(
            client,
            app,
            [
                (
                    AuditOp.TAG_WRITE,
                    {
                        "item_id": 1,
                        "path_before": "/a",
                        "path_after": "/b",
                        "tags_before": {"album_artist": "Old"},
                        "tags_after": {"album_artist": "New"},
                        "backup_path": "/trash/a",
                        "reverts_id": "r" * 32,
                    },
                ),
                (AuditOp.FILE_MOVE, {"item_id": 2, "fail": True}),
            ],
            job_id="j" * 32,
        )
        second = _seed(client, app, [(AuditOp.ITEM_ADD, {"item_id": 1})])

        response = client.get("/v1/audit")
        assert response.status_code == 200
        body = response.json()
        assert body["totalSize"] == 3
        assert body["nextPageToken"] is None
        items = body["items"]
        assert [(i["batchId"], i["op"]) for i in items] == [
            (second, "item_add"),
            (first, "file_move"),
            (first, "tag_write"),
        ]
        tag = items[2]
        assert len(tag.pop("id")) == 32
        assert datetime.fromisoformat(tag.pop("createdAt"))
        assert tag == {
            "batchId": first,
            "jobId": "j" * 32,
            "op": "tag_write",
            "state": "done",
            "itemId": 1,
            "pathBefore": "/a",
            "pathAfter": "/b",
            "tagsBefore": {"album_artist": "Old"},
            "tagsAfter": {"album_artist": "New"},
            "backupPath": "/trash/a",
            "undoneAt": None,
            "undoError": None,
            "error": None,
            "revertsId": "r" * 32,
        }
        assert (items[1]["state"], items[1]["error"]) == ("failed", "boom")

        narrowed = client.get("/v1/audit", params={"batchId": first}).json()
        assert narrowed["totalSize"] == 2
        assert [i["op"] for i in narrowed["items"]] == ["file_move", "tag_write"]
        narrowed = client.get("/v1/audit", params={"itemId": 1}).json()
        assert narrowed["totalSize"] == 2
        assert [i["op"] for i in narrowed["items"]] == ["item_add", "tag_write"]


def test_s14_1_1_2_entry_pages() -> None:
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _seed(client, app, [(AuditOp.TAG_WRITE, {"item_id": n}) for n in range(5)])
        pages = _walk(client, "/v1/audit", pageSize=2)
        assert [len(page) for page in pages] == [2, 2, 1]
        assert [i["itemId"] for page in pages for i in page] == [4, 3, 2, 1, 0]


def test_s14_1_1_3_batches() -> None:
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        job_id = "j" * 32
        _add_job(client, app, job_id)
        edits = _seed(
            client,
            app,
            [
                (AuditOp.TAG_WRITE, {"path_after": "/kept"}),
                (AuditOp.TAG_WRITE, {"path_after": "/undone"}),
                (AuditOp.FILE_MOVE, {"fail": True}),
            ],
            job_id=job_id,
        )
        _mark_undone(client, app, edits, "/undone")
        music = _seed(
            client,
            app,
            [(AuditOp.EXPORT, {"tags_after": {"music_persistent_id": "P"}})],
            job_id="p" * 32,  # a job that was pruned
        )
        m3u8 = _seed(
            client, app, [(AuditOp.EXPORT, {"tags_after": {"format": "m3u8"}})]
        )

        response = client.get("/v1/audit/batches")
        assert response.status_code == 200
        body = response.json()
        assert body["totalSize"] == 3
        assert body["nextPageToken"] is None
        rows = {row["batchId"]: row for row in body["items"]}
        assert [row["batchId"] for row in body["items"]] == [m3u8, music, edits]

        row = rows[edits]
        assert datetime.fromisoformat(row.pop("createdAt"))
        assert row == {
            "batchId": edits,
            "entryCount": 3,
            "undoneCount": 1,
            "failedCount": 1,
            "undoableCount": 1,
            "ops": {"tag_write": 2, "file_move": 1},
            "job": {
                "id": job_id,
                "type": "bulk_edit",
                "state": "succeeded",
                "progressNote": "2 of 2",
            },
        }
        assert rows[music]["ops"] == {"export": 1}
        assert rows[music]["undoableCount"] == 0
        assert rows[music]["job"] is None
        assert rows[m3u8]["undoableCount"] == 1
        assert rows[m3u8]["job"] is None


def test_s14_1_1_4_batch_filter_and_pages() -> None:
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        mine = "j" * 32
        batches = [
            _seed(
                client,
                app,
                [(AuditOp.TAG_WRITE, {}), (AuditOp.TAG_WRITE, {})],
                job_id=mine if n % 2 == 0 else None,
            )
            for n in range(5)
        ]
        pages = _walk(client, "/v1/audit/batches", pageSize=2)
        assert [len(page) for page in pages] == [2, 2, 1]
        assert [r["batchId"] for page in pages for r in page] == batches[::-1]

        body = client.get("/v1/audit/batches", params={"jobId": mine}).json()
        assert body["totalSize"] == 3
        assert [r["batchId"] for r in body["items"]] == batches[::-2]
        assert [r["entryCount"] for r in body["items"]] == [2, 2, 2]


def test_s14_1_1_5_item_add_preview(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        track = client.get("/v1/tracks").json()["items"][0]
        path = Path(track["path"])
        content = path.read_bytes()
        batch = _seed(
            client,
            app,
            [(AuditOp.ITEM_ADD, {"item_id": track["id"], "path_after": str(path)})],
        )
        response = client.post(f"/v1/audit/batches/{batch}/undo", json={})
        assert response.status_code == 200
        body = response.json()
        assert body["refusals"] == []
        assert len(body["items"]) == 1
        item = body["items"][0]
        assert item["before"] == {"file": str(path)}
        assert item["after"] == {"file": None}
        assert path.read_bytes() == content
        assert client.get(f"/v1/tracks/{track['id']}").status_code == 200
        assert _entry_count(client, app) == 1

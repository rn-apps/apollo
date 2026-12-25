"""S6.2.2: the bulk edit job."""

import os
import threading
import time
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from mediafile import MediaFile
from rn_forge.commons.testing import FakeRunner
from rn_forge.sqlalchemy.jobs import Job
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.index.mutations import move_item, write_tags
from apollo_api.index.scan import scan_paths
from apollo_api.platform.models import AuditEntry
from tests.conftest import TrackSpec

type Fixture = Callable[[Sequence[TrackSpec]], Path]


def _specs(*titles: str) -> list[TrackSpec]:
    return [
        {"title": title, "artist": "Z", "album": "A", "genre": "Rock"}
        for title in titles
    ]


@contextmanager
def _scanned(root: Path) -> Iterator[tuple[TestClient, Any, dict[str, int]]]:
    """Scan `root` and yield the track ids by title, in title order."""
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        items = client.get("/v1/tracks").json()["items"]
        ids = {i["title"]: i["id"] for i in sorted(items, key=lambda i: i["title"])}
        yield client, app, ids


def _set(field: str, value: str) -> list[dict[str, Any]]:
    return [{"op": "set", "field": field, "value": value}]


def _bulk(client: TestClient, **body: Any) -> Any:
    return client.post("/v1/tracks/bulk-edit", json=body)


def _dry_run(client: TestClient, **body: Any) -> Any:
    response = _bulk(client, **body)
    assert response.status_code == 200, response.text
    return response.json()


def _submit(client: TestClient, **body: Any) -> str:
    """Dry-run, then apply against the token; return the job id."""
    token = _dry_run(client, **body)["planToken"]
    response = _bulk(client, **body, dryRun=False, planToken=token)
    assert response.status_code == 202, response.text
    return str(response.json()["jobId"])


def _wait(client: TestClient, job_id: str) -> dict[str, Any]:
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        body: dict[str, Any] = client.get(f"/v1/jobs/{job_id}").json()
        if body["state"] in {"succeeded", "failed", "cancelled"}:
            return body
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish")


def _run(client: TestClient, **body: Any) -> dict[str, Any]:
    job = _wait(client, _submit(client, **body))
    assert job["state"] == "succeeded", job
    return job


def _entries(client: TestClient, app: Any) -> list[Any]:
    async def read() -> list[Any]:
        async with app.state.sessions() as session:
            query = select(AuditEntry).order_by(AuditEntry.created_at)
            return list((await session.execute(query)).scalars())

    return client.portal.call(read)  # type: ignore[union-attr]


def _track(client: TestClient, track_id: int) -> dict[str, Any]:
    return client.get(f"/v1/tracks/{track_id}").json()


def _jobs(client: TestClient, job_type: str) -> list[Any]:
    items = client.get("/v1/jobs").json()["items"]
    return [j for j in items if j["type"] == job_type]


def test_s6_2_2_1_queues_job(fixture_library: Fixture) -> None:
    specs = _specs("t0", "t1", "t2")
    specs[2] = {**specs[2], "artist": "Y", "albumartist": "Z"}
    root = fixture_library(specs)
    with _scanned(root) as (client, _, ids):
        body = {"ids": list(ids.values()), "operations": _set("artist", "Y")}
        affected = _dry_run(client, **body)["affected"]
        job = _run(client, **body)
        assert job["type"] == "bulk_edit"
        assert job["result"]["changed"] == affected == 2
        assert job["result"]["failed"] == []
        for track_id in ids.values():
            track = _track(client, track_id)
            assert track["artist"] == "Y"
            assert MediaFile(track["path"]).artist == "Y"


def test_s6_2_2_1b_moves(fixture_library: Fixture) -> None:
    root = fixture_library(_specs("t0", "t1"))
    with _scanned(root) as (client, _, ids):
        body = {"ids": list(ids.values()), "operations": _set("album", "B")}
        items = _dry_run(client, **body)["items"]
        _run(client, **body)
        assert len(items) == 2
        for item in items:
            relocation = item["relocation"]
            assert not Path(relocation["from"]).exists()
            assert Path(relocation["to"]).is_file()
            assert _track(client, item["id"])["path"] == relocation["to"]


def test_s6_2_2_2_one_batch(fixture_library: Fixture) -> None:
    root = fixture_library(_specs("t0", "t1"))
    with _scanned(root) as (client, app, ids):
        paths = {i: Path(_track(client, i)["path"]) for i in ids.values()}
        job_id = _submit(client, ids=list(ids.values()), operations=_set("album", "B"))
        job = _wait(client, job_id)
        batch_id = job["result"]["batchId"]
        entries = _entries(client, app)
        assert len(entries) == 4
        assert {(e.batch_id, e.job_id) for e in entries} == {(batch_id, job_id)}

        url = f"/v1/audit/batches/{batch_id}/undo"
        token = client.post(url, json={}).json()["planToken"]
        response = client.post(url, json={"dryRun": False, "planToken": token})
        assert response.status_code == 202
        assert _wait(client, response.json()["jobId"])["state"] == "succeeded"
        for track_id, path in paths.items():
            track = _track(client, track_id)
            assert (track["album"], track["path"]) == ("A", str(path))
            assert MediaFile(str(path)).album == "A"


def test_s6_2_2_3_partial_failure(
    fixture_library: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = fixture_library(_specs("t0", "t1", "t2"))
    with _scanned(root) as (client, app, ids):
        bad = ids["t1"]

        def fail_one(lib: Any, item_id: int, changes: Any) -> None:
            if item_id == bad:
                raise OSError("disk")
            write_tags(lib, item_id, changes)

        monkeypatch.setattr("apollo_api.workflows.edit_apply.write_tags", fail_one)
        job = _run(client, ids=list(ids.values()), operations=_set("artist", "Y"))
        assert job["result"]["failed"] == [{"id": bad, "reason": "disk"}]
        assert job["result"]["changed"] == 2
        for track_id in ids.values():
            expected = "Z" if track_id == bad else "Y"
            assert MediaFile(_track(client, track_id)["path"]).artist == expected
        states = {e.item_id: e.state for e in _entries(client, app)}
        assert states == {ids["t0"]: "done", bad: "failed", ids["t2"]: "done"}


def test_s6_2_2_3b_move_failure(
    fixture_library: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = fixture_library(_specs("t0", "t1", "t2"))
    with _scanned(root) as (client, _, ids):
        bad = ids["t0"]
        path = _track(client, bad)["path"]

        def fail_first(
            lib: Any, item_id: int, destination: Path, **kwargs: Any
        ) -> None:
            if item_id == bad:
                raise OSError("disk")
            move_item(lib, item_id, destination, **kwargs)

        monkeypatch.setattr("apollo_api.workflows.edit_apply.move_item", fail_first)
        job = _run(client, ids=list(ids.values()), operations=_set("album", "B"))
        assert job["result"]["failed"] == [{"id": bad, "reason": "disk"}]
        assert job["result"]["changed"] == 2
        track = _track(client, bad)
        assert (track["album"], track["path"]) == ("A", path)
        assert MediaFile(path).album == "A"
        for title in ("t1", "t2"):
            track = _track(client, ids[title])
            assert track["album"] == "B"
            assert Path(track["path"]).parent.name == "B"
            assert MediaFile(track["path"]).album == "B"


def test_s6_2_2_4_stale(fixture_library: Fixture) -> None:
    root = fixture_library(_specs("t0"))
    with _scanned(root) as (client, _, ids):
        body = {"ids": [ids["t0"]], "operations": _set("artist", "Y")}
        token = _dry_run(client, **body)["planToken"]
        path = Path(_track(client, ids["t0"])["path"])
        stat = path.stat()
        os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))
        response = _bulk(client, **body, dryRun=False, planToken=token)
        assert response.status_code == 409
        assert response.json()["type"] == "/problems/plan-stale"
        assert _jobs(client, "bulk_edit") == []


def test_s6_2_2_5_cancel(
    fixture_library: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = fixture_library(_specs("t0", "t1", "t2"))
    started = threading.Event()
    release = threading.Event()

    def block_first(lib: Any, item_id: int, changes: Any) -> None:
        if not started.is_set():
            started.set()
            release.wait(10)
        write_tags(lib, item_id, changes)

    monkeypatch.setattr("apollo_api.workflows.edit_apply.write_tags", block_first)
    with _scanned(root) as (client, app, ids):
        paths = {i: _track(client, i)["path"] for i in ids.values()}
        job_id = _submit(client, ids=list(ids.values()), operations=_set("artist", "Y"))
        try:
            assert started.wait(5)
            assert client.post(f"/v1/jobs/{job_id}/cancel").status_code == 202
        finally:
            release.set()
        assert _wait(client, job_id)["state"] == "cancelled"
        first, *rest = ids.values()
        assert MediaFile(paths[first]).artist == "Y"
        for track_id in rest:
            assert MediaFile(paths[track_id]).artist == "Z"
            assert _track(client, track_id)["artist"] == "Z"
        assert [(e.item_id, e.state) for e in _entries(client, app)] == [
            (first, "done")
        ]


def test_s6_2_2_6_payload(fixture_library: Fixture) -> None:
    root = fixture_library(_specs("t0", "t1"))
    with _scanned(root) as (client, app, ids):
        operations = _set("artist", "Y")
        job_id = _submit(client, query="artist:Z", operations=operations)

        async def read() -> Any:
            async with app.state.sessions() as session:
                return (await session.get_one(Job, job_id)).payload

        payload = client.portal.call(read)  # type: ignore[union-attr]
        assert set(payload) == {"ids", "operations"}
        assert sorted(payload["ids"]) == sorted(ids.values())
        assert payload["operations"] == operations
        assert _wait(client, job_id)["state"] == "succeeded"


def test_s6_2_2_7_route_only() -> None:
    with TestClient(create_app(runner=FakeRunner())) as client:
        response = client.post(
            "/v1/jobs",
            json={"type": "bulk_edit", "payload": {"ids": [1], "operations": []}},
        )
        assert response.status_code == 422
        assert response.json()["type"] == "/problems/validation-error"
        assert response.json()["detail"] == (
            "job type bulk_edit is queued through its own route"
        )
        assert _jobs(client, "bulk_edit") == []

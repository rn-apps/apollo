"""S14.2.1: the undo route and job."""

import os
import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from mediafile import MediaFile
from rn_forge.commons.testing import FakeRunner
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.platform.models import AuditEntry
from tests.conftest import TrackSpec

_ONE: list[TrackSpec] = [{"title": "One", "artist": "A", "album": "X", "genre": "Rock"}]


def _setup(client: TestClient, app: Any, root: Path) -> tuple[int, Path]:
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
    item = client.get("/v1/tracks").json()["items"][0]
    return item["id"], Path(item["path"])


def _entries(client: TestClient, app: Any, batch_id: str) -> list[Any]:
    async def read() -> list[Any]:
        async with app.state.sessions() as session:
            query = select(AuditEntry).where(AuditEntry.batch_id == batch_id)
            return list((await session.execute(query)).scalars())

    return client.portal.call(read)  # type: ignore[union-attr]


def _edit(client: TestClient, track_id: int, artist: str) -> str:
    url = f"/v1/tracks/{track_id}"
    plan = client.patch(url, json={"changes": {"artist": artist}}).json()
    done = client.patch(
        url,
        json={
            "changes": {"artist": artist},
            "dryRun": False,
            "planToken": plan["planToken"],
        },
    )
    assert done.status_code == 200
    return str(done.json()["batchId"])


def _undo(client: TestClient, batch_id: str, **body: Any) -> Any:
    return client.post(f"/v1/audit/batches/{batch_id}/undo", json=body)


def _wait(client: TestClient, job_id: str) -> dict[str, Any]:
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        body: dict[str, Any] = client.get(f"/v1/jobs/{job_id}").json()
        if body["state"] in {"succeeded", "failed"}:
            return body
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish")


def _apply(client: TestClient, batch: str) -> dict[str, Any]:
    token = _undo(client, batch).json()["planToken"]
    response = _undo(client, batch, dryRun=False, planToken=token)
    assert response.status_code == 202
    return _wait(client, response.json()["jobId"])


def _undo_jobs(client: TestClient) -> list[Any]:
    items = client.get("/v1/jobs").json()["items"]
    return [j for j in items if j["type"] == "undo"]


def test_s14_2_1_1_preview(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        batch = _edit(client, track_id, "New")
        response = _undo(client, batch)
        assert response.status_code == 200
        body = response.json()
        assert len(body["items"]) == 1
        item = body["items"][0]
        assert item["id"] == track_id
        assert Path(item["path"]) == path
        assert item["before"] == {"artist": "New"}
        assert item["after"] == {"artist": "A"}
        assert item["relocation"] is None
        assert body["refusals"] == []
        assert body["affected"] == 1
        assert len(body["planToken"]) == 64
        assert MediaFile(str(path)).artist == "New"
        assert client.get(f"/v1/tracks/{track_id}").json()["artist"] == "New"


def test_s14_2_1_2_apply(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        batch = _edit(client, track_id, "New")
        original = _entries(client, app, batch)
        assert len(original) == 1
        token = _undo(client, batch).json()["planToken"]
        response = _undo(client, batch, dryRun=False, planToken=token)
        assert response.status_code == 202
        job = _wait(client, response.json()["jobId"])
        assert job["state"] == "succeeded"
        assert job["type"] == "undo"
        result = job["result"]
        assert isinstance(result["batchId"], str)
        assert len(result["batchId"]) == 32
        assert result["batchId"] != batch
        assert result["undone"] == [original[0].id]
        assert result["failed"] == []
        assert MediaFile(str(path)).artist == "A"
        assert client.get(f"/v1/tracks/{track_id}").json()["artist"] == "A"
        reverted = _entries(client, app, result["batchId"])
        assert len(reverted) == 1
        assert reverted[0].reverts_id == original[0].id


def test_s14_2_1_3_changed_since(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        first = _edit(client, track_id, "New")
        _edit(client, track_id, "Newer")
        response = _undo(client, first)
        assert response.status_code == 200
        body = response.json()
        assert body["items"] == []
        assert body["affected"] == 0
        assert len(body["refusals"]) == 1
        assert body["refusals"][0]["id"] == track_id
        assert body["refusals"][0]["code"] == "changed-since"
        apply = _undo(client, first, dryRun=False, planToken=body["planToken"])
        assert apply.status_code == 202
        job = _wait(client, apply.json()["jobId"])
        assert job["state"] == "succeeded"
        assert job["result"]["undone"] == []
        assert job["result"]["failed"] == []
        assert MediaFile(str(path)).artist == "Newer"
        assert client.get(f"/v1/tracks/{track_id}").json()["artist"] == "Newer"
        entry = _entries(client, app, first)[0]
        assert entry.undo_error == "skipped"
        assert entry.undone_at is None


def test_s14_2_1_4_nothing_left(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, _ = _setup(client, app, root)
        batch = _edit(client, track_id, "New")
        assert _apply(client, batch)["state"] == "succeeded"
        response = _undo(client, batch)
        assert response.status_code == 200
        body = response.json()
        assert body["items"] == []
        assert body["refusals"] == []
        assert body["affected"] == 0
        missing = _undo(client, "nope")
        assert missing.status_code == 404
        assert missing.json()["type"] == "/problems/not-found"
        assert missing.json()["detail"] == "audit batch nope not found"


def test_s14_2_1_5_stale(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        batch = _edit(client, track_id, "New")
        token = _undo(client, batch).json()["planToken"]
        st = path.stat()
        os.utime(path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000_000))
        stale = _undo(client, batch, dryRun=False, planToken=token)
        assert stale.status_code == 409
        assert stale.json()["type"] == "/problems/plan-stale"
        missing = _undo(client, batch, dryRun=False)
        assert missing.status_code == 409
        assert missing.json()["type"] == "/problems/plan-stale"
        assert _undo_jobs(client) == []
        assert client.get(f"/v1/tracks/{track_id}").json()["artist"] == "New"
        generic = client.post(
            "/v1/jobs", json={"type": "undo", "payload": {"batchId": batch}}
        )
        assert generic.status_code == 422
        assert generic.json()["type"] == "/problems/validation-error"
        assert _undo_jobs(client) == []

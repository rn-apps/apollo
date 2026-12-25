"""S6.1.2: a path-field edit moves the file to beets' destination."""

import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from mediafile import MediaFile
from rn_forge.commons.testing import FakeRunner
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.platform.models import AuditEntry
from tests.conftest import TrackSpec

_ONE: list[TrackSpec] = [{"title": "One", "artist": "A", "album": "X", "genre": "Rock"}]
_TWO: list[TrackSpec] = [
    *_ONE,
    {"title": "One", "artist": "A", "album": "Y", "genre": "Rock"},
]


def _setup(client: TestClient, app: Any, root: Path) -> tuple[int, Path]:
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
    items = client.get("/v1/tracks").json()["items"]
    item = next(i for i in items if i["album"] == "X")
    return item["id"], Path(item["path"])


def _entries(client: TestClient, app: Any, batch_id: str | None = None) -> list[Any]:
    async def read() -> list[Any]:
        async with app.state.sessions() as session:
            query = select(AuditEntry).order_by(AuditEntry.created_at)
            if batch_id is not None:
                query = query.where(AuditEntry.batch_id == batch_id)
            return list((await session.execute(query)).scalars())

    return client.portal.call(read)  # type: ignore[union-attr]


def _plan(client: TestClient, track_id: int, changes: dict[str, Any]) -> Any:
    response = client.patch(f"/v1/tracks/{track_id}", json={"changes": changes})
    assert response.status_code == 200
    return response.json()


def _commit(client: TestClient, track_id: int, changes: dict[str, Any]) -> Any:
    token = _plan(client, track_id, changes)["planToken"]
    return client.patch(
        f"/v1/tracks/{track_id}",
        json={"changes": changes, "dryRun": False, "planToken": token},
    )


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


def test_s6_1_2_1_preview_relocation(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        item = _plan(client, track_id, {"album": "Y"})["items"][0]
        assert item["relocation"] == {
            "from": str(path),
            "to": str(root.resolve() / "Rock/A/Y/One.mp3"),
        }
        assert path.is_file()


def test_s6_1_2_2_apply_moves(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        done = _commit(client, track_id, {"album": "Y"})
        assert done.status_code == 200
        body = done.json()
        new = root.resolve() / "Rock/A/Y/One.mp3"
        assert body["track"]["album"] == "Y"
        assert body["track"]["path"] == str(new)
        assert MediaFile(str(new)).album == "Y"
        assert not path.exists()
        assert not path.parent.exists()
        entries = _entries(client, app, body["batchId"])
        assert [(e.op, e.state) for e in entries] == [
            ("tag_write", "done"),
            ("file_move", "done"),
        ]


def test_s6_1_2_3_destination_exists(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TWO)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        other = root / "Rock/A/Y/One.mp3"
        before = (path.read_bytes(), other.read_bytes())
        plan = _plan(client, track_id, {"album": "Y"})
        assert plan["items"] == []
        assert plan["affected"] == 0
        assert [(r["id"], r["code"]) for r in plan["refusals"]] == [
            (track_id, "destination-exists")
        ]
        response = client.patch(
            f"/v1/tracks/{track_id}",
            json={
                "changes": {"album": "Y"},
                "dryRun": False,
                "planToken": plan["planToken"],
            },
        )
        assert response.status_code == 409
        assert response.json()["type"] == "/problems/conflict"
        assert (path.read_bytes(), other.read_bytes()) == before
        assert _entries(client, app) == []


def test_s6_1_2_4_non_path_field(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, _ = _setup(client, app, root)
        item = _plan(client, track_id, {"mood": "Calm"})["items"][0]
        assert item["relocation"] is None


def test_s6_1_2_5_undo_moves_back(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        batch = _commit(client, track_id, {"album": "Y"}).json()["batchId"]
        preview = _undo(client, batch).json()
        assert len(preview["items"]) == 2
        assert preview["refusals"] == []
        response = _undo(client, batch, dryRun=False, planToken=preview["planToken"])
        assert response.status_code == 202
        assert _wait(client, response.json()["jobId"])["state"] == "succeeded"
        assert path.is_file()
        assert MediaFile(str(path)).album == "X"
        track = client.get(f"/v1/tracks/{track_id}").json()
        assert (track["album"], track["path"]) == ("X", str(path))


def test_s6_1_2_6_disc_directory(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, _ = _setup(client, app, root)
        item = _plan(client, track_id, {"disc": 2})["items"][0]
        assert item["relocation"]["to"] == str(
            root.resolve() / "Rock/A/X/Disc 02/One.mp3"
        )
        assert _commit(client, track_id, {"disc": 2}).status_code == 200
        item = _plan(client, track_id, {"album": "Y"})["items"][0]
        assert item["relocation"]["to"] == str(
            root.resolve() / "Rock/A/Y/Disc 02/One.mp3"
        )


def test_s6_1_2_7_move_failure_restores_tags(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail(*args: Any, **kwargs: Any) -> None:
        raise OSError("disk")

    monkeypatch.setattr("apollo_api.workflows.edit_apply.move_item", fail)
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        response = _commit(client, track_id, {"album": "Y"})
        assert response.status_code == 500
        assert response.json()["type"] == "/problems/write-failed"
        assert MediaFile(str(path)).album == "X"
        assert client.get(f"/v1/tracks/{track_id}").json()["album"] == "X"
        by_op = {e.op: e for e in _entries(client, app) if e.reverts_id is None}
        assert by_op["tag_write"].undone_at is not None
        assert by_op["file_move"].state == "failed"


def test_s6_1_2_8_case_only(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
    tmp_path: Path,
) -> None:
    (tmp_path / "a").touch()
    if not (tmp_path / "A").exists():
        pytest.skip("case-sensitive filesystem")
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, _ = _setup(client, app, root)
        plan = _plan(client, track_id, {"title": "ONE"})
        assert len(plan["items"]) == 1
        assert plan["items"][0]["relocation"] is None
        assert plan["refusals"] == []


def test_s6_1_2_9_legacy_id_before(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, _ = _setup(client, app, root)

        def seed(lib: Any) -> None:
            item = lib.get_item(track_id)
            item["legacy_id"] = "L1"
            item.store()

        app.state.library.submit(seed).result()
        changes = {"legacy_id": "L2"}
        plan = _plan(client, track_id, changes)
        assert plan["items"][0]["before"] == {"legacy_id": "L1"}
        batch = _commit(client, track_id, changes).json()["batchId"]
        preview = _undo(client, batch).json()
        assert len(preview["items"]) == 1
        assert preview["refusals"] == []

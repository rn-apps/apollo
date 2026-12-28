"""S8.1.4: discard staged files to trash, previewed first and reversible."""

import os
import shutil
import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from mutagen.id3 import ID3, TXXX
from rn_forge.commons.testing import FakeRunner
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.platform.models import AuditEntry
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

Build = Callable[[Sequence[TrackSpec]], Path]

_NAMES = ["a/1.mp3", "2.mp3"]


def _spec(title: str) -> TrackSpec:
    return {"title": title, "artist": "A", "album": "X", "genre": "Rock"}


def _stage(fixture_library: Build, names: Sequence[str]) -> Path:
    """Build one file per name, and one that stays in the library."""
    root = fixture_library([_spec(f"t{i}") for i in range(len(names) + 1)])
    inbox = get_settings().inbox_path
    for i, name in enumerate(names):
        (inbox / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.move(root / "Rock" / "A" / "X" / f"t{i}.mp3", inbox / name)
    return inbox


def _client() -> TestClient:
    return TestClient(create_app(runner=FakeRunner()))


def _entries(client: TestClient) -> list[Any]:
    async def read() -> list[Any]:
        async with client.app.state.sessions() as session:  # type: ignore[attr-defined]
            query = select(AuditEntry).order_by(AuditEntry.created_at)
            return list((await session.execute(query)).scalars())

    return client.portal.call(read)  # type: ignore[union-attr]


def _delete(client: TestClient, paths: Sequence[str], **body: Any) -> Any:
    return client.request("DELETE", "/v1/inbox", json={"paths": list(paths), **body})


def _preview(client: TestClient, paths: Sequence[str]) -> Any:
    response = _delete(client, paths)
    assert response.status_code == 200, response.text
    return response.json()


def _discard(client: TestClient, paths: Sequence[str]) -> Any:
    token = _preview(client, paths)["planToken"]
    response = _delete(client, paths, dryRun=False, planToken=token)
    assert response.status_code == 200, response.text
    return response.json()


def _undo_preview(client: TestClient, batch_id: str) -> Any:
    response = client.post(f"/v1/audit/batches/{batch_id}/undo", json={})
    assert response.status_code == 200, response.text
    return response.json()


def _undo_apply(client: TestClient, batch_id: str) -> None:
    """Run the undo job and require it to succeed."""
    token = _undo_preview(client, batch_id)["planToken"]
    response = client.post(
        f"/v1/audit/batches/{batch_id}/undo",
        json={"dryRun": False, "planToken": token},
    )
    assert response.status_code == 202, response.text
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        job: dict[str, Any] = client.get(f"/v1/jobs/{response.json()['jobId']}").json()
        if job["state"] in {"succeeded", "failed"}:
            assert job["state"] == "succeeded", job
            assert job["result"]["failed"] == []
            return
        time.sleep(0.05)
    raise AssertionError("undo job did not finish")


def test_s8_1_4_1_discard(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, _NAMES)
    with _client() as client:
        plan = _preview(client, [*_NAMES, "gone.mp3"])
        assert plan["affected"] == 2
        assert [item["path"] for item in plan["items"]] == _NAMES
        assert [(item["before"], item["after"]) for item in plan["items"]] == [
            ({}, {}),
            ({}, {}),
        ]
        assert all((inbox / name).is_file() for name in _NAMES)
        assert _entries(client) == []

        done = _discard(client, _NAMES)
        assert done["changed"] == 2
        assert done["failed"] == []
        entries = _entries(client)
        assert {entry.batch_id for entry in entries} == {done["batchId"]}
        trash = get_settings().trash_path / done["batchId"]
        assert sorted(entry.backup_path for entry in entries) == sorted(
            str(trash / name) for name in _NAMES
        )
        for entry in entries:
            assert entry.op == "item_remove"
            assert entry.state == "done"
            assert entry.item_id is None
            assert Path(entry.path_before).is_absolute()
            assert Path(entry.backup_path).is_file()
        assert not any((inbox / name).exists() for name in _NAMES)
        assert not (inbox / "a").exists()
        assert inbox.is_dir()
        assert _delete(client, _NAMES).status_code == 422


def test_s8_1_4_2_undo(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, _NAMES)
    (inbox / "bad.mp3").write_text("this is text")
    names = [*_NAMES, "bad.mp3"]
    before = [(inbox / name).read_bytes() for name in names]
    root = get_settings().library_root
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        total = client.get("/v1/tracks").json()["totalSize"]
        assert total == 1
        batch = _discard(client, names)["batchId"]
        preview = _undo_preview(client, batch)
        assert preview["refusals"] == []
        assert len(preview["items"]) == 3
        entries = {entry.path_before: entry for entry in _entries(client)}
        for item in preview["items"]:
            assert item["id"] == 0
            assert item["relocation"] == {
                "from": entries[item["path"]].backup_path,
                "to": item["path"],
            }
        _undo_apply(client, batch)
        assert [(inbox / name).read_bytes() for name in names] == before
        assert client.get("/v1/tracks").json()["totalSize"] == total


def test_s8_1_4_3_stale(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, _NAMES)
    with _client() as client:
        token = _preview(client, _NAMES)["planToken"]
        os.utime(inbox / "2.mp3", ns=(1, 1))
        response = _delete(client, _NAMES, dryRun=False, planToken=token)
        assert response.status_code == 409
        assert response.json()["type"] == "/problems/plan-stale"
        assert all((inbox / name).is_file() for name in _NAMES)
        assert _entries(client) == []


def test_s8_1_4_4_undo_refused(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, _NAMES)
    with _client() as client:
        batch = _discard(client, _NAMES)["batchId"]
        (inbox / "2.mp3").write_bytes(b"new file")
        preview = _undo_preview(client, batch)
        (refusal,) = preview["refusals"]
        assert refusal["code"] == "changed-since"
        assert "2.mp3" in refusal["message"]
        assert len(preview["items"]) == 1
        _undo_apply(client, batch)
        assert (inbox / "2.mp3").read_bytes() == b"new file"
        assert (inbox / "a/1.mp3").is_file()


def test_s8_1_4_5_restorable(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["one.mp3"])
    path = inbox / "one.mp3"
    tags = ID3(path)
    tags.add(TXXX(encoding=3, desc="junk", text=["x"]))
    tags.save(path)
    with _client() as client:
        url = "/v1/inbox/clean-tags"
        token = client.post(url, json={"path": "one.mp3"}).json()["planToken"]
        done = client.post(
            url, json={"path": "one.mp3", "dryRun": False, "planToken": token}
        ).json()
        (item,) = _undo_preview(client, done["batchId"])["items"]
        (entry,) = _entries(client)
        assert item["relocation"] == {
            "from": entry.backup_path,
            "to": str(path.resolve()),
        }

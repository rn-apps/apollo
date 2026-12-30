"""S8.2.1: edit and clean one staged file, previewed first and reversible."""

import shutil
import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from mediafile import MediaFile
from mutagen.id3 import ID3, TXXX
from rn_forge.commons.runtime.commands import CommandResult
from rn_forge.commons.testing import FakeRunner
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.platform.models import AuditEntry, AuditOp, AuditState, new_id
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

Build = Callable[[Sequence[TrackSpec]], Path]

ICLOUD = ("defaults", "read", "com.apple.Music", "iCloudLibraryEnabled")


def _spec(title: str) -> TrackSpec:
    return {"title": title, "artist": "A", "album": "X", "genre": "Rock"}


def _stage(fixture_library: Build, names: Sequence[str]) -> Path:
    """Build one file per name and move each to that path under the inbox."""
    root = fixture_library([_spec(f"t{i}") for i in range(len(names))])
    inbox = get_settings().inbox_path
    for i, name in enumerate(names):
        (inbox / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.move(root / "Rock" / "A" / "X" / f"t{i}.mp3", inbox / name)
    return inbox


def _dirty(path: Path) -> None:
    tags = ID3(path)
    tags.add(TXXX(encoding=3, desc="junk", text=["x"]))
    tags.save(path)


def _client() -> TestClient:
    return TestClient(create_app(runner=FakeRunner()))


def _entries(client: TestClient) -> list[Any]:
    async def read() -> list[Any]:
        async with client.app.state.sessions() as session:  # type: ignore[attr-defined]
            query = select(AuditEntry).order_by(AuditEntry.created_at)
            return list((await session.execute(query)).scalars())

    return client.portal.call(read)  # type: ignore[union-attr]


def _post(client: TestClient, route: str, path: str, **body: Any) -> Any:
    return client.post(f"/v1/inbox/{route}", json={"path": path, **body})


def _preview(client: TestClient, route: str, path: str, **body: Any) -> Any:
    response = _post(client, route, path, **body)
    assert response.status_code == 200, response.text
    return response.json()


def _apply(client: TestClient, route: str, path: str, **body: Any) -> Any:
    token = _preview(client, route, path, **body)["planToken"]
    response = _post(client, route, path, dryRun=False, planToken=token, **body)
    assert response.status_code == 200, response.text
    return response.json()


def _undo(client: TestClient, batch_id: str, **body: Any) -> Any:
    return client.post(f"/v1/audit/batches/{batch_id}/undo", json=body)


def _undo_preview(client: TestClient, batch_id: str) -> Any:
    response = _undo(client, batch_id)
    assert response.status_code == 200, response.text
    return response.json()


def _undo_apply(client: TestClient, batch_id: str) -> str:
    """Run the undo job and return the undo batch's id."""
    token = _undo_preview(client, batch_id)["planToken"]
    response = _undo(client, batch_id, dryRun=False, planToken=token)
    assert response.status_code == 202, response.text
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        job: dict[str, Any] = client.get(f"/v1/jobs/{response.json()['jobId']}").json()
        if job["state"] in {"succeeded", "failed"}:
            assert job["state"] == "succeeded", job
            assert job["result"]["failed"] == []
            return str(job["result"]["batchId"])
        time.sleep(0.05)
    raise AssertionError("undo job did not finish")


def test_s8_2_1_1_edit(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["a/one.mp3"])
    path = inbox / "a" / "one.mp3"
    changes = {"album": "New", "genres": ["Pop", "Folk"]}
    with _client() as client:
        before = path.read_bytes()
        plan = _preview(client, "edit", "a/one.mp3", changes=changes)
        (item,) = plan["items"]
        assert item["target"] == "inbox:a/one.mp3"
        assert item["path"] == "a/one.mp3"
        assert item["before"] == {"album": "X", "genres": ["Rock"]}
        assert item["after"] == changes
        assert "relocation" not in item
        assert plan["affected"] == 1
        assert path.read_bytes() == before

        done = _apply(client, "edit", "a/one.mp3", changes=changes)
        assert done["file"]["path"] == "a/one.mp3"
        assert done["file"]["album"] == "New"
        assert done["file"]["genres"] == ["Pop", "Folk"]
        media = MediaFile(str(path))
        assert (media.album, media.genres) == ("New", ["Pop", "Folk"])
        (entry,) = _entries(client)
        assert entry.op == "tag_write"
        assert entry.state == "done"
        assert entry.item_id is None
        assert entry.batch_id == done["batchId"]
        assert entry.path_before == entry.path_after == str(path.resolve())
        assert client.get("/v1/tracks").json()["totalSize"] == 0

        same = _apply(client, "edit", "a/one.mp3", changes=changes)
        assert same["file"]["album"] == "New"
        assert len(_entries(client)) == 1


def test_s8_2_1_2_validation(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["one.mp3"])
    (inbox / "bad.mp3").write_text("this is text")
    outside = get_settings().library_root / "outside.mp3"
    shutil.copy(inbox / "one.mp3", outside)
    changes = {"bogus": 1, "year": "x"}
    with _client() as client:
        track = client.patch("/v1/tracks/1", json={"changes": changes})
        staged = _post(client, "edit", "one.mp3", changes=changes)
        assert staged.status_code == 422
        assert staged.json()["errors"] == track.json()["errors"]
        mood = _post(client, "edit", "one.mp3", changes={"mood": "calm"})
        assert mood.status_code == 422
        (error,) = mood.json()["errors"]
        assert error["pointer"] == "/changes/mood"
        assert error["detail"] == "is not an editable field"
        escape = "../../library/outside.mp3"
        assert (inbox / escape).is_file()
        for route, body in (("edit", {"changes": {}}), ("clean-tags", {})):
            gone = _post(client, route, escape, **body)
            assert gone.status_code == 404
            assert gone.json()["type"] == "/problems/not-found"
            bad = _post(client, route, "bad.mp3", **body)
            assert bad.status_code == 409
            assert "bad.mp3 cannot be read" in bad.json()["detail"]


def test_s8_2_1_3_clean(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["one.mp3"])
    path = inbox / "one.mp3"
    _dirty(path)
    root = get_settings().library_root
    shutil.copy(path, root / "one.mp3")
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        track_id = client.get("/v1/tracks").json()["items"][0]["id"]
        track = client.post(f"/v1/tracks/{track_id}/clean-tags", json={}).json()
        plan = _preview(client, "clean-tags", "one.mp3")
        (item,) = plan["items"]
        assert item["target"] == "inbox:one.mp3"
        assert item["before"] == track["items"][0]["before"]
        assert item["after"] == track["items"][0]["after"]
        assert plan["affected"] == track["affected"]
        _apply(client, "clean-tags", "one.mp3")
        assert "TXXX:junk" not in ID3(path)
        (entry,) = _entries(client)
        assert entry.op == "file_replace"
        assert entry.item_id is None
        backup = get_settings().trash_path / entry.batch_id / "one.mp3"
        assert entry.backup_path == str(backup)
        assert backup.is_file()
        assert _preview(client, "clean-tags", "one.mp3")["items"] == []


def test_s8_2_1_4_undo(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["edit.mp3", "clean.mp3", "other.mp3", "clear.mp3"])
    _dirty(inbox / "clean.mp3")
    with _client() as client:
        changes: dict[str, Any] = {"album": "New"}
        batch = _apply(client, "edit", "edit.mp3", changes=changes)["batchId"]
        preview = _undo_preview(client, batch)
        assert len(preview["items"]) == 1
        assert preview["refusals"] == []
        assert preview["items"][0]["id"] == 0
        assert preview["items"][0]["path"] == str((inbox / "edit.mp3").resolve())
        _undo_apply(client, batch)
        assert MediaFile(str(inbox / "edit.mp3")).album == "X"

        dirty = (inbox / "clean.mp3").read_bytes()
        batch = _apply(client, "clean-tags", "clean.mp3")["batchId"]
        cleaned = (inbox / "clean.mp3").read_bytes()
        assert cleaned != dirty
        undo_batch = _undo_apply(client, batch)
        assert (inbox / "clean.mp3").read_bytes() == dirty
        _undo_apply(client, undo_batch)
        assert (inbox / "clean.mp3").read_bytes() == cleaned

        batch = _apply(client, "edit", "other.mp3", changes=changes)["batchId"]
        media = MediaFile(str(inbox / "other.mp3"))
        media.album = "Changed again"
        media.save()
        preview = _undo_preview(client, batch)
        assert preview["items"] == []
        (refusal,) = preview["refusals"]
        assert refusal["code"] == "changed-since"
        assert "other.mp3" in refusal["message"]

        cleared: dict[str, Any] = {"album": "", "genres": [""]}
        batch = _apply(client, "edit", "clear.mp3", changes=cleared)["batchId"]
        assert _preview(client, "edit", "clear.mp3", changes=cleared)["items"] == []
        preview = _undo_preview(client, batch)
        assert len(preview["items"]) == 1
        assert preview["refusals"] == []
        _undo_apply(client, batch)
        media = MediaFile(str(inbox / "clear.mp3"))
        assert (media.album, media.genres) == ("X", ["Rock"])


def test_s8_2_1_6_undo_locked(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["one.mp3"])
    app = create_app(runner=FakeRunner({ICLOUD: CommandResult(0, "1\n")}))
    with TestClient(app) as client:
        done = _apply(client, "edit", "one.mp3", changes={"album": "New"})
        _undo_apply(client, done["batchId"])
        assert MediaFile(str(inbox / "one.mp3")).album == "X"

        async def add() -> None:
            async with app.state.sessions() as session:
                session.add(
                    AuditEntry(
                        id=new_id(),
                        batch_id="tracked",
                        op=AuditOp.TAG_WRITE,
                        state=AuditState.DONE,
                        item_id=1,
                        path_before="/nowhere.mp3",
                        path_after="/nowhere.mp3",
                        tags_before={"album": "X"},
                        tags_after={"album": "New"},
                    )
                )
                await session.commit()

        client.portal.call(add)  # type: ignore[union-attr]
        refused = _undo(client, "tracked")
        assert refused.status_code == 409
        assert refused.json()["type"] == "/problems/capability-unavailable"


def test_s8_2_1_5_stale(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["one.mp3"])
    path = inbox / "one.mp3"
    _dirty(path)
    requests: tuple[tuple[str, dict[str, Any]], ...] = (
        ("edit", {"changes": {"album": "New"}}),
        ("clean-tags", {}),
    )
    with _client() as client:
        tokens = [
            _preview(client, route, "one.mp3", **body)["planToken"]
            for route, body in requests
        ]
        media = MediaFile(str(path))
        media.title = "A much longer new title"
        media.save()
        before = path.read_bytes()
        for (route, body), token in zip(requests, tokens, strict=True):
            for extra in ({"planToken": token}, {}):
                response = _post(
                    client, route, "one.mp3", dryRun=False, **extra, **body
                )
                assert response.status_code == 409
                assert response.json()["type"] == "/problems/plan-stale"
        assert path.read_bytes() == before
        assert _entries(client) == []

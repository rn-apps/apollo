"""S8.2.2: common tags and bulk edit over staged files."""

import shutil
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
from apollo_api.index.mutations import write_file_tags
from apollo_api.index.scan import scan_paths
from apollo_api.media.fields import register_fields
from apollo_api.platform.models import AuditEntry, AuditState
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

Build = Callable[[Sequence[TrackSpec]], Path]

_NAMES = ["a/1.mp3", "a/2.mp3", "a/3.mp3"]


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


def _tag(path: Path, **tags: Any) -> None:
    register_fields()
    media = MediaFile(str(path))
    for key, value in tags.items():
        setattr(media, key, value)
    media.save()


def _language(path: Path) -> Any:
    register_fields()
    return MediaFile(str(path)).language


def _client() -> TestClient:
    return TestClient(create_app(runner=FakeRunner()))


def _entries(client: TestClient) -> list[Any]:
    async def read() -> list[Any]:
        async with client.app.state.sessions() as session:  # type: ignore[attr-defined]
            query = select(AuditEntry).order_by(AuditEntry.created_at)
            return list((await session.execute(query)).scalars())

    return client.portal.call(read)  # type: ignore[union-attr]


def _post(client: TestClient, route: str, paths: Sequence[str], **body: Any) -> Any:
    return client.post(f"/v1/inbox/{route}", json={"paths": list(paths), **body})


def _ok(client: TestClient, route: str, paths: Sequence[str], **body: Any) -> Any:
    response = _post(client, route, paths, **body)
    assert response.status_code == 200, response.text
    return response.json()


def _set(field: str, value: Any) -> list[dict[str, Any]]:
    return [{"op": "set", "field": field, "value": value}]


def _undo(client: TestClient, batch_id: str) -> None:
    """Preview the batch's undo, run the job and require it to succeed."""
    url = f"/v1/audit/batches/{batch_id}/undo"
    token = client.post(url, json={}).json()["planToken"]
    response = client.post(url, json={"dryRun": False, "planToken": token})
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


def test_s8_2_2_1_common(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, _NAMES)
    _tag(inbox / "a/2.mp3", artist="B")
    root = get_settings().library_root
    for i, name in enumerate(_NAMES):
        shutil.copy(inbox / name, root / f"{i}.mp3")
    (inbox / "bad.mp3").write_text("this is text")
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        paths = [*_NAMES, "./a/1.mp3", "bad.mp3", "gone.mp3"]
        staged = _ok(client, "common-tags", paths)
        assert staged["scopeCount"] == 3
        fields = staged["fields"]
        assert fields["album"]["uniform"] is True
        assert fields["album"]["value"] == "X"
        assert fields["artist"]["distinctCount"] == 2
        assert fields["language"]["presentCount"] == 0

        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        ids = [t["id"] for t in client.get("/v1/tracks").json()["items"]]
        response = client.post("/v1/tracks/common-tags", json={"ids": ids})
        assert response.status_code == 200, response.text
        indexed = response.json()["fields"]
        del indexed["mood"]
        assert fields == indexed


def test_s8_2_2_2_bulk(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, _NAMES)
    _tag(inbox / "a/1.mp3", language="eng")
    before = [(inbox / name).read_bytes() for name in _NAMES]
    operations = _set("language", "eng")
    with _client() as client:
        plan = _ok(client, "bulk-edit", _NAMES, operations=operations)
        assert plan["affected"] == 2
        assert plan["truncated"] is False
        assert [item["path"] for item in plan["items"]] == _NAMES[1:]
        assert [(inbox / name).read_bytes() for name in _NAMES] == before

        done = _ok(
            client,
            "bulk-edit",
            _NAMES,
            operations=operations,
            dryRun=False,
            planToken=plan["planToken"],
        )
        assert done["changed"] == 2
        assert done["failed"] == []
        assert [_language(inbox / name) for name in _NAMES] == ["eng"] * 3
        entries = _entries(client)
        assert len(entries) == 2
        assert {entry.batch_id for entry in entries} == {done["batchId"]}

        _undo(client, done["batchId"])
        assert [_language(inbox / name) for name in _NAMES] == ["eng", None, None]


def test_s8_2_2_3_partial(
    fixture_library: Build, monkeypatch: pytest.MonkeyPatch
) -> None:
    inbox = _stage(fixture_library, _NAMES)
    (inbox / "bad.mp3").write_text("this is text")
    broken = (inbox / "a/2.mp3").resolve()

    def write(path: Path, changes: Any) -> None:
        if path == broken:
            raise OSError("disk says no")
        write_file_tags(path, changes)

    monkeypatch.setattr("apollo_api.workflows.inbox_edit.write_file_tags", write)
    paths = [*_NAMES, "bad.mp3"]
    operations = _set("language", "eng")
    unreadable = {"path": "bad.mp3", "reason": "inbox file bad.mp3 cannot be read"}
    with _client() as client:
        plan = _ok(client, "bulk-edit", paths, operations=operations)
        assert plan["refusals"] == [
            {
                "target": "inbox:bad.mp3",
                "code": "unreadable",
                "message": unreadable["reason"],
            }
        ]
        done = _ok(
            client,
            "bulk-edit",
            paths,
            operations=operations,
            dryRun=False,
            planToken=plan["planToken"],
        )
        assert done["changed"] == 2
        assert done["failed"] == [
            unreadable,
            {"path": "a/2.mp3", "reason": "disk says no"},
        ]
        states = {entry.path_before: entry.state for entry in _entries(client)}
        assert states[str(broken)] == AuditState.FAILED
        assert [_language(inbox / name) for name in _NAMES] == ["eng", None, "eng"]


def test_s8_2_2_4_refused(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, _NAMES)
    refused = [
        (_set("mood", "calm"), "field"),
        (_set("bogus", "x"), "field"),
        (_set("album", "  "), "value"),
    ]
    operations = _set("language", "eng")
    with _client() as client:
        for bad, member in refused:
            response = _post(client, "bulk-edit", _NAMES, operations=bad)
            assert response.status_code == 422, response.text
            (error,) = response.json()["errors"]
            assert error["pointer"].split("/")[-3:] == ["operations", "0", member]
        assert _post(client, "bulk-edit", [], operations=operations).status_code == 422
        assert _post(client, "common-tags", []).status_code == 422

        token = _ok(client, "bulk-edit", _NAMES, operations=operations)["planToken"]
        _tag(inbox / "a/3.mp3", title="Changed")
        before = [(inbox / name).read_bytes() for name in _NAMES]
        response = _post(
            client,
            "bulk-edit",
            _NAMES,
            operations=operations,
            dryRun=False,
            planToken=token,
        )
        assert response.status_code == 409
        assert response.json()["type"] == "/problems/plan-stale"
        assert [(inbox / name).read_bytes() for name in _NAMES] == before
        assert _entries(client) == []

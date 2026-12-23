"""S6.1.1: plan tokens and the tag patch route."""

import os
from collections.abc import Callable, Sequence
from functools import partial
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from mediafile import MediaFile
from rn_forge.commons.fs.paths import PathUtils
from rn_forge.commons.runtime.commands import CommandResult
from rn_forge.commons.testing import FakeRunner
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.index.fields import FieldDescriptor
from apollo_api.index.scan import scan_paths
from apollo_api.platform.models import AuditEntry
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.audit import undo
from apollo_api.workflows.plans import TargetState, plan_token
from apollo_api.workflows.tracks import validate_changes
from tests.conftest import TrackSpec

ICLOUD = ("defaults", "read", "com.apple.Music", "iCloudLibraryEnabled")
_ONE: list[TrackSpec] = [{"title": "One", "artist": "A", "album": "X", "genre": "Rock"}]


def _setup(client: TestClient, app: Any, root: Path) -> tuple[int, Path]:
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
    item = client.get("/v1/tracks").json()["items"][0]
    return item["id"], Path(item["path"])


def _entries(client: TestClient, app: Any, batch_id: str | None = None) -> list[Any]:
    async def read() -> list[Any]:
        async with app.state.sessions() as session:
            query = select(AuditEntry)
            if batch_id is not None:
                query = query.where(AuditEntry.batch_id == batch_id)
            return list((await session.execute(query)).scalars())

    return client.portal.call(read)  # type: ignore[union-attr]


def test_s6_1_1_1_token_deterministic() -> None:
    s = TargetState(1, "/a", 5, None)
    base = plan_token("op", {"changes": {"a": 1, "b": 2}}, [s])
    assert base == plan_token("op", {"changes": {"b": 2, "a": 1}}, [s])
    assert base == plan_token(
        "op", {"changes": {"a": 1, "b": 2}, "dryRun": True, "planToken": "x"}, [s]
    )
    assert base != plan_token(
        "op", {"changes": {"a": 1, "b": 2}}, [TargetState(1, "/a", 6, None)]
    )
    assert base != plan_token("op", {"changes": {"a": 1, "b": 3}}, [s])


def test_s6_1_1_2_dry_run_writes_nothing(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        before = path.read_bytes()
        response = client.patch(
            f"/v1/tracks/{track_id}", json={"changes": {"title": "New"}}
        )
        assert response.status_code == 200
        body = response.json()
        assert len(body["items"]) == 1
        item = body["items"][0]
        assert item["before"] == {"title": "One"}
        assert item["after"] == {"title": "New"}
        assert item["relocation"] is None
        assert body["refusals"] == []
        assert body["affected"] == 1
        assert len(body["planToken"]) == 64
        assert path.read_bytes() == before
        assert client.get(f"/v1/tracks/{track_id}").json()["title"] == "One"
        same = client.patch(
            f"/v1/tracks/{track_id}", json={"changes": {"title": "One"}}
        )
        assert same.json()["items"] == []


def test_s6_1_1_3_apply_writes_and_audits(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        url = f"/v1/tracks/{track_id}"
        changes = {"title": "New"}
        plan = client.patch(url, json={"changes": changes}).json()
        done = client.patch(
            url,
            json={"changes": changes, "dryRun": False, "planToken": plan["planToken"]},
        )
        assert done.status_code == 200
        body = done.json()
        assert body["track"]["title"] == "New"
        assert MediaFile(str(path)).title == "New"
        entries = _entries(client, app, body["batchId"])
        assert len(entries) == 1
        assert entries[0].op == "tag_write"
        assert entries[0].state == "done"
        assert entries[0].tags_before == {"title": "One"}
        assert entries[0].tags_after == {"title": "New"}


def test_s6_1_1_4_stale_token(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        url = f"/v1/tracks/{track_id}"
        changes = {"title": "New"}
        plan = client.patch(url, json={"changes": changes}).json()
        st = path.stat()
        os.utime(path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000_000))
        stale = client.patch(
            url,
            json={"changes": changes, "dryRun": False, "planToken": plan["planToken"]},
        )
        assert stale.status_code == 409
        assert stale.json()["type"] == "/problems/plan-stale"
        missing = client.patch(url, json={"changes": changes, "dryRun": False})
        assert missing.status_code == 409
        assert missing.json()["type"] == "/problems/plan-stale"
        assert MediaFile(str(path)).title == "One"
        assert client.get(url).json()["title"] == "One"
        assert _entries(client, app) == []


def test_s6_1_1_5_validation(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, _ = _setup(client, app, root)
        response = client.patch(
            f"/v1/tracks/{track_id}",
            json={"changes": {"arrangers": ["x"], "bogus": 1, "year": "x"}},
        )
        assert response.status_code == 422
        problem = response.json()
        assert problem["type"] == "/problems/validation-error"
        assert [e["pointer"] for e in problem["errors"]] == [
            "/changes/arrangers",
            "/changes/bogus",
            "/changes/year",
        ]
    errors = validate_changes(
        {"title": "x"},
        (
            FieldDescriptor(
                name="title",
                label="Title",
                kind="text",
                group="identity",
                order=1,
                read_only=True,
            ),
        ),
    )
    assert len(errors) == 1
    assert errors[0]["detail"] == "is read-only"


def test_s6_1_1_6_guards(
    fixture_library: Callable[[Sequence[TrackSpec]], Path], tmp_path: Path
) -> None:
    root = fixture_library(_ONE)
    off = create_app(runner=FakeRunner({ICLOUD: CommandResult(0, "1\n")}))
    with TestClient(off) as client:
        response = client.patch("/v1/tracks/1", json={"changes": {"title": "N"}})
        assert response.status_code == 409
        assert response.json()["type"] == "/problems/capability-unavailable"
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        gone = client.patch("/v1/tracks/999999", json={"changes": {"title": "N"}})
        assert gone.status_code == 404
        assert gone.json()["type"] == "/problems/not-found"
        PathUtils.move_no_clobber(path, tmp_path / "gone.mp3")
        missing = client.patch(
            f"/v1/tracks/{track_id}", json={"changes": {"title": "N"}}
        )
        assert missing.status_code == 409
        assert missing.json()["type"] == "/problems/file-missing"


def test_s6_1_1_7_undo_roundtrip(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        url = f"/v1/tracks/{track_id}"
        changes = {"title": "New"}
        plan = client.patch(url, json={"changes": changes}).json()
        batch_id = client.patch(
            url,
            json={"changes": changes, "dryRun": False, "planToken": plan["planToken"]},
        ).json()["batchId"]
        result = client.portal.call(  # type: ignore[union-attr]
            partial(
                undo,
                batch_id,
                sessions=app.state.sessions,
                library=app.state.library,
                settings=get_settings(),
            )
        )
        assert len(result.undone) == 1
        assert MediaFile(str(path)).title == "One"
        assert client.get(url).json()["title"] == "One"

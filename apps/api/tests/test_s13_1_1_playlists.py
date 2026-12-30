"""S13.1.1: the playlists API."""

import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.platform.models import AuditEntry, AuditOp
from tests.conftest import TrackSpec

_URL = "/v1/playlists"
_TRACKS: list[TrackSpec] = [
    {"title": "One", "artist": "A", "album": "X", "genre": "Rock", "track": 1},
    {"title": "Two", "artist": "B", "album": "X", "genre": "Rock", "track": 2},
    {"title": "Three", "artist": "C", "album": "X", "genre": "Rock", "track": 3},
]


def _setup(client: TestClient, app: Any, root: Path) -> list[int]:
    """Scan the library and return the ids of One, Two and Three."""
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
    items = client.get("/v1/tracks").json()["items"]
    ids = {item["title"]: item["id"] for item in items}
    return [ids["One"], ids["Two"], ids["Three"]]


def _audit(client: TestClient, app: Any) -> list[AuditEntry]:
    async def read() -> list[AuditEntry]:
        async with app.state.sessions() as session:
            return list((await session.execute(select(AuditEntry))).scalars())

    return client.portal.call(read)  # type: ignore[union-attr]


def _write(client: TestClient, method: str, url: str, **body: Any) -> dict[str, Any]:
    """Dry-run a write, apply its token and return the applied answer."""
    plan = client.request(method, url, json=body)
    assert plan.status_code == 200, plan.text
    done = client.request(
        method,
        url,
        json={**body, "dryRun": False, "planToken": plan.json()["planToken"]},
    )
    assert done.status_code == 200, done.text
    return done.json()


def _delete(client: TestClient, pid: str) -> str:
    url = f"{_URL}/{pid}"
    token = client.delete(url).json()["planToken"]
    done = client.delete(url, params={"dryRun": False, "planToken": token})
    assert done.status_code == 200, done.text
    return str(done.json()["batchId"])


def _create(client: TestClient, name: str, ids: list[int]) -> tuple[str, str]:
    """Create a playlist and return its id and the batch id."""
    done = _write(client, "POST", _URL, name=name, ids=ids)
    return done["playlistId"], done["batchId"]


def _ids(client: TestClient, pid: str) -> list[int]:
    return client.get(f"{_URL}/{pid}").json()["ids"]


def _preview(client: TestClient, batch_id: str) -> dict[str, Any]:
    response = client.post(f"/v1/audit/batches/{batch_id}/undo", json={})
    assert response.status_code == 200, response.text
    return response.json()


def _undo(client: TestClient, batch_id: str) -> None:
    plan = _preview(client, batch_id)
    assert plan["refusals"] == []
    assert len(plan["items"]) == 1
    response = client.post(
        f"/v1/audit/batches/{batch_id}/undo",
        json={"dryRun": False, "planToken": plan["planToken"]},
    )
    assert response.status_code == 202, response.text
    job_id = response.json()["jobId"]
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        state = client.get(f"/v1/jobs/{job_id}").json()["state"]
        if state in {"succeeded", "failed"}:
            assert state == "succeeded"
            return
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish")


def test_s13_1_1_1_create(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        one, two, three = _setup(client, app, root)
        body = {"name": "  Mix  ", "ids": [three, one, three]}
        response = client.post(_URL, json=body)
        assert response.status_code == 200
        plan = response.json()
        assert plan["affected"] == 1
        assert plan["refusals"] == []
        item = plan["items"][0]
        assert item["path"] == "Playlist: Mix"
        assert item["before"] == {"name": None, "tracks": None, "added": None}
        assert item["after"] == {
            "name": "Mix",
            "tracks": 2,
            "added": ["Three — C", "One — A"],
        }
        assert client.get(_URL).json()["items"] == []
        assert _audit(client, app) == []

        stale = client.post(_URL, json={**body, "dryRun": False, "planToken": "x"})
        assert stale.status_code == 409

        done = client.post(
            _URL, json={**body, "dryRun": False, "planToken": plan["planToken"]}
        ).json()
        pid = done["playlistId"]
        detail = client.get(f"{_URL}/{pid}").json()
        assert detail["name"] == "Mix"
        assert detail["kind"] == "static"
        assert detail["ids"] == [three, one]
        assert detail["fromApple"] is False
        entries = _audit(client, app)
        assert [(e.op, e.batch_id) for e in entries] == [
            (AuditOp.PLAYLIST_WRITE, done["batchId"])
        ]
        assert two not in detail["ids"]


def test_s13_1_1_2_list_and_read(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        one, two, three = _setup(client, app, root)
        _create(client, "Charlie", [])
        pid, _ = _create(client, "Alpha", [three, one, two])
        _create(client, "Bravo", [one])

        first = client.get(_URL, params={"pageSize": 2}).json()
        assert [(p["name"], p["trackCount"]) for p in first["items"]] == [
            ("Alpha", 3),
            ("Bravo", 1),
        ]
        rest = client.get(
            _URL, params={"pageSize": 2, "pageToken": first["nextPageToken"]}
        ).json()
        assert [(p["name"], p["trackCount"]) for p in rest["items"]] == [("Charlie", 0)]
        assert rest["nextPageToken"] is None

        assert _ids(client, pid) == [three, one, two]
        url = f"{_URL}/{pid}/tracks"
        page = client.get(url, params={"pageSize": 2}).json()
        assert page["totalSize"] == 3
        assert [(t["id"], t["position"]) for t in page["items"]] == [
            (three, 1),
            (one, 2),
        ]
        last = client.get(
            url, params={"pageSize": 2, "pageToken": page["nextPageToken"]}
        ).json()
        assert [(t["id"], t["position"]) for t in last["items"]] == [(two, 3)]
        assert last["nextPageToken"] is None
        narrowed = client.get(url, params={"q": "title:Two"}).json()
        assert [(t["id"], t["position"]) for t in narrowed["items"]] == [(two, 3)]
        assert narrowed["totalSize"] == 1
        assert client.get(f"{_URL}/nope").status_code == 404
        assert client.get(f"{_URL}/nope/tracks").status_code == 404


def test_s13_1_1_3_rename_and_delete(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        one, _two, _three = _setup(client, app, root)
        pid, _ = _create(client, "Mix", [one])
        _create(client, "Taken", [])
        url = f"{_URL}/{pid}"

        taken = client.patch(url, json={"name": "Taken"})
        assert taken.status_code == 409
        assert client.post(_URL, json={"name": "Taken"}).status_code == 409
        assert client.patch(url, json={"name": "   "}).status_code == 422
        assert client.post(_URL, json={"name": "n" * 201}).status_code == 422
        assert client.patch(f"{_URL}/nope", json={"name": "N"}).status_code == 404
        assert client.delete(f"{_URL}/nope").status_code == 404

        same = client.patch(url, json={"name": "Mix"}).json()
        assert (same["items"], same["affected"]) == ([], 0)
        plan = client.patch(url, json={"name": "New"}).json()
        assert plan["items"][0]["before"] == {"name": "Mix"}
        assert plan["items"][0]["after"] == {"name": "New"}
        assert client.get(url).json()["name"] == "Mix"
        _write(client, "PATCH", url, name="New")
        assert client.get(url).json()["name"] == "New"

        preview = client.delete(url).json()
        assert preview["items"][0]["before"] == {
            "name": "New",
            "tracks": 1,
            "removed": ["One — A"],
        }
        assert client.get(url).status_code == 200
        _delete(client, pid)
        assert client.get(url).status_code == 404


def test_s13_1_1_4_tracks(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        one, two, three = _setup(client, app, root)
        pid, _ = _create(client, "Mix", [one])
        url = f"{_URL}/{pid}/tracks"

        plan = client.post(url, json={"ids": [two, one, 999, three]}).json()
        assert plan["refusals"] == [
            {
                "id": 999,
                "code": "unknown-track",
                "message": "track 999 is not in the library",
            }
        ]
        assert plan["items"][0]["after"]["added"] == ["Two — B", "Three — C"]
        assert _ids(client, pid) == [one]
        _write(client, "POST", url, ids=[two, one, 999, three])
        assert _ids(client, pid) == [one, two, three]

        order = client.patch(f"{_URL}/{pid}", json={"ids": [one, three, two]}).json()
        assert order["items"][0]["before"] == {"order": ["2. Two — B", "3. Three — C"]}
        assert order["items"][0]["after"] == {"order": ["2. Three — C", "3. Two — B"]}

        _write(client, "POST", f"{url}/remove", ids=[two])
        assert _ids(client, pid) == [one, three]


def test_s13_1_1_5_undo(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        one, two, _three = _setup(client, app, root)

        pid, created = _create(client, "Gone", [one])
        _undo(client, created)
        assert client.get(f"{_URL}/{pid}").status_code == 404

        pid, _ = _create(client, "Mix", [one])
        url = f"{_URL}/{pid}"
        renamed = _write(client, "PATCH", url, name="New")["batchId"]
        other, _ = _create(client, "Mix", [])
        taken = _preview(client, renamed)
        assert [(r["code"], r["message"]) for r in taken["refusals"]] == [
            ("changed-since", "another playlist is now named Mix")
        ]
        _delete(client, other)
        _undo(client, renamed)
        assert client.get(url).json()["name"] == "Mix"

        deleted = _delete(client, pid)
        _undo(client, deleted)
        assert client.get(url).json()["name"] == "Mix"
        assert _ids(client, pid) == [one]

        added = _write(client, "POST", f"{url}/tracks", ids=[two])["batchId"]
        _undo(client, added)
        assert _ids(client, pid) == [one]

        added = _write(client, "POST", f"{url}/tracks", ids=[two])["batchId"]
        _write(client, "POST", f"{url}/tracks/remove", ids=[one])
        refused = _preview(client, added)
        assert refused["items"] == []
        assert [(r["code"], r["message"]) for r in refused["refusals"]] == [
            ("changed-since", "playlist changed since this batch")
        ]
        assert _ids(client, pid) == [two]

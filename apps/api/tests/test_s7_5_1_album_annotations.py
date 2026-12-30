"""S7.5.1: the album annotation API and its re-key."""

import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

type Fixture = Callable[[Sequence[TrackSpec]], Path]

_KEY = "rock/a/x"
_NAMES = {"albumartist": "A", "album": "X"}


def _specs(*titles: str, album: str = "X") -> list[TrackSpec]:
    return [
        {"title": title, "artist": "A", "album": album, "genre": "Rock"}
        for title in titles
    ]


def _scan(client: TestClient, app: Any, root: Path) -> dict[str, int]:
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
    items = client.get("/v1/tracks").json()["items"]
    return {item["title"]: item["id"] for item in items}


def _wait(client: TestClient, job_id: str) -> dict[str, Any]:
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        body: dict[str, Any] = client.get(f"/v1/jobs/{job_id}").json()
        if body["state"] in {"succeeded", "failed"}:
            return body
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish")


def _undo(client: TestClient, batch_id: str, **body: Any) -> Any:
    return client.post(f"/v1/audit/batches/{batch_id}/undo", json=body)


def _apply_undo(client: TestClient, batch_id: str) -> None:
    preview = _undo(client, batch_id).json()
    assert preview["refusals"] == []
    response = _undo(client, batch_id, dryRun=False, planToken=preview["planToken"])
    assert response.status_code == 202, response.text
    job = _wait(client, response.json()["jobId"])
    assert job["state"] == "succeeded", job
    assert job["result"]["failed"] == []


def _set_album(client: TestClient, ids: list[int], album: str) -> str:
    """Bulk-set `album` over the tracks; return the job's batch id."""
    body: dict[str, Any] = {
        "ids": ids,
        "operations": [{"op": "set", "field": "album", "value": album}],
    }
    token = client.post("/v1/tracks/bulk-edit", json=body).json()["planToken"]
    response = client.post(
        "/v1/tracks/bulk-edit", json={**body, "dryRun": False, "planToken": token}
    )
    assert response.status_code == 202, response.text
    job = _wait(client, response.json()["jobId"])
    assert job["state"] == "succeeded", job
    assert job["result"]["failed"] == []
    return str(job["result"]["batchId"])


def _url(key: str) -> str:
    return f"/v1/annotations/albums/{quote(key)}"


def _get(client: TestClient, key: str) -> dict[str, Any]:
    response = client.get(_url(key))
    assert response.status_code == 200, response.text
    return response.json()


def _row(client: TestClient, key: str) -> dict[str, Any]:
    """The annotation without its timestamp."""
    body = _get(client, key)
    del body["updatedAt"]
    return body


def _plan(client: TestClient, key: str, **fields: Any) -> dict[str, Any]:
    response = client.post(_url(key), json={**_NAMES, **fields})
    assert response.status_code == 200, response.text
    return response.json()


def _commit(client: TestClient, key: str, token: str, **fields: Any) -> Any:
    body = {**_NAMES, **fields, "dryRun": False, "planToken": token}
    return client.post(_url(key), json=body)


def _save(client: TestClient, key: str, **fields: Any) -> str:
    token = _plan(client, key, **fields)["planToken"]
    response = _commit(client, key, token, **fields)
    assert response.status_code == 200, response.text
    return str(response.json()["batchId"])


def _delete(client: TestClient, key: str) -> str:
    url = f"/v1/annotations/album/{quote(key)}"
    token = client.delete(url).json()["planToken"]
    response = client.delete(url, params={"dryRun": False, "planToken": token})
    assert response.status_code == 200, response.text
    return str(response.json()["batchId"])


def test_s7_5_1_1_key(fixture_library: Fixture) -> None:
    root = fixture_library(_specs("T1", "T2"))
    folder = root / "Rock" / "A" / "X"
    for disc, title in enumerate(("T1", "T2"), start=1):
        (folder / f"Disc {disc}").mkdir()
        (folder / f"{title}.mp3").rename(folder / f"Disc {disc}" / f"{title}.mp3")
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _scan(client, app, root)
        (album,) = client.get("/v1/albums").json()["items"]
        assert album["annotationKey"] == _KEY
        assert client.get(f"/v1/albums/{album['id']}").json()["annotationKey"] == _KEY
        found = client.get("/v1/albums", params={"q": "title:T2"}).json()["items"]
        assert [a["annotationKey"] for a in found] == [_KEY]


def test_s7_5_1_1_key_through_a_link(
    fixture_library: Fixture, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    link = tmp_path / "linked"
    link.symlink_to(fixture_library(_specs("T1")))
    monkeypatch.setenv("APOLLO_LIBRARY_ROOT", str(link))
    get_settings.cache_clear()
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _scan(client, app, get_settings().library_root)
        (album,) = client.get("/v1/albums").json()["items"]
        assert album["annotationKey"] == _KEY


def test_s7_5_1_2_save(fixture_library: Fixture) -> None:
    fixture_library(_specs("T1"))
    with TestClient(create_app(runner=FakeRunner())) as client:
        body = _get(client, _KEY)
        assert body["exists"] is False
        assert (body["albumKey"], body["albumartist"], body["album"]) == (_KEY, "", "")
        assert body["edition"] is None

        fields = {"edition": " Deluxe ", "notes": ""}
        plan = _plan(client, _KEY, **fields)
        assert plan["affected"] == 1
        assert plan["items"][0]["after"] == {"edition": "Deluxe"}
        assert _get(client, _KEY)["exists"] is False

        done = _commit(client, _KEY, plan["planToken"], **fields)
        assert done.status_code == 200, done.text
        assert done.json()["batchId"]
        body = _get(client, "Rock/A/X")
        assert body["exists"] is True
        assert body["albumKey"] == _KEY
        assert (body["albumartist"], body["album"]) == ("A", "X")
        assert body["edition"] == "Deluxe"
        assert body["notes"] is None
        assert _plan(client, _KEY, **fields)["items"] == []

        stale = _plan(client, _KEY, catalogNumber="1")
        _save(client, _KEY, catalogNumber="2")
        response = _commit(client, _KEY, stale["planToken"], catalogNumber="1")
        assert response.status_code == 409
        assert response.json()["type"] == "/problems/plan-stale"
        assert _get(client, _KEY)["catalogNumber"] == "2"

        url = f"/v1/annotations/album/{quote(_KEY)}"
        preview = client.delete(url)
        assert preview.status_code == 200, preview.text
        assert preview.json()["affected"] == 1
        assert _get(client, _KEY)["exists"] is True
        _delete(client, _KEY)
        assert _get(client, _KEY)["exists"] is False
        assert client.delete(url).status_code == 404


def test_s7_5_1_3_undo(fixture_library: Fixture) -> None:
    fixture_library(_specs("T1"))
    with TestClient(create_app(runner=FakeRunner())) as client:
        absent = _row(client, _KEY)
        created = _save(client, _KEY, edition="one", notes="first")
        _apply_undo(client, created)
        assert _row(client, _KEY) == absent

        _save(client, _KEY, edition="one", notes="first")
        first = _row(client, _KEY)
        edited = _save(client, _KEY, edition="two", purchasedAt="2020")
        _apply_undo(client, edited)
        assert _row(client, _KEY) == first

        deleted = _delete(client, _KEY)
        _apply_undo(client, deleted)
        assert _row(client, _KEY) == first

        edited = _save(client, _KEY, notes="second")
        _save(client, _KEY, notes="third")
        preview = _undo(client, edited).json()
        assert preview["items"] == []
        assert [r["code"] for r in preview["refusals"]] == ["changed-since"]
        assert _get(client, _KEY)["notes"] == "third"


def test_s7_5_1_4_rekey(fixture_library: Fixture) -> None:
    root = fixture_library(_specs("T1", "T2") + _specs("T3", album="Taken"))
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        ids = _scan(client, app, root)
        both = [ids["T1"], ids["T2"]]
        _save(client, _KEY, notes="kept")
        before = _row(client, _KEY)
        paths = [client.get(f"/v1/tracks/{i}").json()["path"] for i in both]

        batch = _set_album(client, both, "Y")
        assert _get(client, _KEY)["exists"] is False
        moved = _get(client, "rock/a/y")
        assert (moved["albumartist"], moved["album"], moved["notes"]) == (
            "A",
            "Y",
            "kept",
        )
        _apply_undo(client, batch)
        assert [client.get(f"/v1/tracks/{i}").json()["path"] for i in both] == paths
        assert all(Path(path).is_file() for path in paths)
        assert _row(client, _KEY) == before
        assert _get(client, "rock/a/y")["exists"] is False

        # One track of two: the old folder still has the other.
        _set_album(client, [ids["T1"]], "Part")
        assert _row(client, _KEY) == before
        assert _get(client, "rock/a/part")["exists"] is False

        # Onto an annotated folder: the job succeeds and both rows stay.
        _save(client, "rock/a/taken", notes="other")
        _set_album(client, [ids["T2"]], "Taken")
        track = client.get(f"/v1/tracks/{ids['T2']}").json()
        assert Path(track["path"]).parent.name == "Taken"
        assert _row(client, _KEY) == before
        assert _get(client, "rock/a/taken")["notes"] == "other"


def test_s7_5_1_5_rebuild(fixture_library: Fixture) -> None:
    root = fixture_library(_specs("T1"))
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _scan(client, app, root)
        _save(client, _KEY, edition="one")

    get_settings().beets_db_path.unlink()
    rebuilt = create_app(runner=FakeRunner())
    with TestClient(rebuilt) as client:
        _scan(client, rebuilt, root)
        assert _get(client, _KEY)["exists"] is True

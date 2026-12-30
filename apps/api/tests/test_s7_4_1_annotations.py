"""S7.4.1: the artist annotation API."""

import sqlite3
import time
from collections.abc import Callable, Sequence
from contextlib import closing
from pathlib import Path
from typing import Any
from urllib.parse import quote

from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.index import facets
from apollo_api.index.scan import scan_paths
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

type Fixture = Callable[[Sequence[TrackSpec]], Path]

_BAND = "Earth, Wind & Fire"


def _specs(*artists: str) -> list[TrackSpec]:
    # An album artist of its own, so an artist edit can leave a name on no track.
    return [
        {
            "title": f"T{n}",
            "artist": artist,
            "albumartist": "Various",
            "album": "X",
            "genre": "Rock",
        }
        for n, artist in enumerate(artists, start=1)
    ]


def _scan(client: TestClient, app: Any, root: Path) -> dict[str, int]:
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
    items = client.get("/v1/tracks").json()["items"]
    return {item["title"]: item["id"] for item in items}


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
    assert done.status_code == 200, done.text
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


def _apply_undo(client: TestClient, batch_id: str) -> None:
    preview = _undo(client, batch_id).json()
    assert preview["refusals"] == []
    response = _undo(client, batch_id, dryRun=False, planToken=preview["planToken"])
    assert response.status_code == 202, response.text
    job = _wait(client, response.json()["jobId"])
    assert job["state"] == "succeeded", job
    assert job["result"]["failed"] == []


def _url(name: str) -> str:
    return f"/v1/annotations/artists/{quote(name)}"


def _get(client: TestClient, name: str) -> dict[str, Any]:
    response = client.get(_url(name))
    assert response.status_code == 200, response.text
    return response.json()


def _row(client: TestClient, name: str) -> dict[str, Any]:
    """The annotation without its timestamp."""
    body = _get(client, name)
    del body["updatedAt"]
    return body


def _plan(client: TestClient, name: str, **fields: Any) -> dict[str, Any]:
    response = client.post(_url(name), json=fields)
    assert response.status_code == 200, response.text
    return response.json()


def _commit(client: TestClient, name: str, token: str, **fields: Any) -> Any:
    return client.post(_url(name), json={**fields, "dryRun": False, "planToken": token})


def _save(client: TestClient, name: str, **fields: Any) -> str:
    token = _plan(client, name, **fields)["planToken"]
    response = _commit(client, name, token, **fields)
    assert response.status_code == 200, response.text
    return str(response.json()["batchId"])


def _delete(client: TestClient, key: str) -> str:
    url = f"/v1/annotations/artist/{quote(key)}"
    token = client.delete(url).json()["planToken"]
    response = client.delete(url, params={"dryRun": False, "planToken": token})
    assert response.status_code == 200, response.text
    return str(response.json()["batchId"])


def _artists(client: TestClient) -> dict[str, int]:
    values = client.get("/v1/facets/artist").json()["values"]
    return {v["value"]: v["count"] for v in values}


def test_s7_4_1_1_defaults(fixture_library: Fixture) -> None:
    fixture_library(_specs("A"))
    with TestClient(create_app(runner=FakeRunner())) as client:
        body = _get(client, "Miles Davis")
        assert body["exists"] is False
        assert body["artistType"] == "unknown"
        assert body["displayName"] == "Miles Davis"
        assert body["noSplit"] is False


def test_s7_4_1_2_save(fixture_library: Fixture) -> None:
    fixture_library(_specs("A"))
    with TestClient(create_app(runner=FakeRunner())) as client:
        fields = {"artistType": "solo", "country": " US ", "notes": ""}
        plan = _plan(client, "Miles Davis", **fields)
        assert plan["affected"] == 1
        assert plan["items"][0]["after"] == {"artist_type": "solo", "country": "US"}
        assert _get(client, "Miles Davis")["exists"] is False

        done = _commit(client, "Miles Davis", plan["planToken"], **fields)
        assert done.status_code == 200, done.text
        assert done.json()["batchId"]
        body = _get(client, "miles  davis")
        assert body["exists"] is True
        assert body["key"] == "miles davis"
        assert body["displayName"] == "Miles Davis"
        assert body["artistType"] == "solo"
        assert body["country"] == "US"
        assert body["notes"] is None
        assert _plan(client, "miles davis", **fields)["items"] == []

        stale = _plan(client, "Miles Davis", born="1926")
        _save(client, "Miles Davis", born="1927")
        response = _commit(client, "Miles Davis", stale["planToken"], born="1926")
        assert response.status_code == 409
        assert response.json()["type"] == "/problems/plan-stale"
        assert _get(client, "Miles Davis")["born"] == "1927"


def test_s7_4_1_3_delete(fixture_library: Fixture) -> None:
    fixture_library(_specs("A"))
    with TestClient(create_app(runner=FakeRunner())) as client:
        _save(client, "Miles Davis", artistType="solo")
        url = "/v1/annotations/artist/miles%20davis"
        preview = client.delete(url)
        assert preview.status_code == 200, preview.text
        assert preview.json()["affected"] == 1
        assert _get(client, "Miles Davis")["exists"] is True
        _delete(client, "miles davis")
        assert _get(client, "Miles Davis")["exists"] is False
        assert client.delete(url).status_code == 404


def test_s7_4_1_4_undo(fixture_library: Fixture) -> None:
    fixture_library(_specs("A"))
    with TestClient(create_app(runner=FakeRunner())) as client:
        name = "Miles Davis"
        absent = _row(client, name)
        created = _save(client, name, artistType="solo", notes="first")
        _apply_undo(client, created)
        assert _row(client, name) == absent

        _save(client, name, artistType="solo", notes="first")
        first = _row(client, name)
        edited = _save(client, name, artistType="band", born="1926")
        _apply_undo(client, edited)
        assert _row(client, name) == first

        deleted = _delete(client, "miles davis")
        _apply_undo(client, deleted)
        assert _row(client, name) == first

        edited = _save(client, name, notes="second")
        _save(client, name, notes="third")
        preview = _undo(client, edited).json()
        assert preview["items"] == []
        assert [r["code"] for r in preview["refusals"]] == ["changed-since"]
        assert _get(client, name)["notes"] == "third"


def test_s7_4_1_5_no_split(fixture_library: Fixture) -> None:
    root = fixture_library(_specs(_BAND))
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _scan(client, app, root)
        assert _artists(client) == {"Earth": 1, "Wind & Fire": 1}
        batch = _save(client, _BAND, artistType="band")
        assert _get(client, _BAND)["noSplit"] is True
        assert _artists(client) == {_BAND: 1}

    facets.configure_no_split(())
    restarted = create_app(runner=FakeRunner())
    with TestClient(restarted) as client:
        assert _artists(client) == {_BAND: 1}
        _apply_undo(client, batch)
        assert _artists(client) == {"Earth": 1, "Wind & Fire": 1}


def test_s7_4_1_6_rename(fixture_library: Fixture) -> None:
    root = fixture_library(_specs("Old", "Old", "Part", "Part", "Taken", "Bulk"))
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        ids = _scan(client, app, root)
        for name in ("Old", "Part", "Taken", "Bulk"):
            _save(client, name, notes=name)

        # Every track: the first edit leaves one behind, the second moves it.
        _edit(client, ids["T1"], "New")
        assert _get(client, "Old")["exists"] is True
        assert _get(client, "New")["exists"] is False
        batch = _edit(client, ids["T2"], "New")
        assert _get(client, "Old")["exists"] is False
        moved = _get(client, "New")
        assert (moved["displayName"], moved["notes"]) == ("New", "Old")
        _apply_undo(client, batch)
        assert _get(client, "New")["exists"] is False
        assert _get(client, "Old")["notes"] == "Old"

        # The old name annotated again since: undoing the rename is refused.
        batch = _edit(client, ids["T2"], "New")
        _save(client, "Old", notes="again")
        codes = [r["code"] for r in _undo(client, batch).json()["refusals"]]
        assert codes == ["changed-since"]

        # Onto an annotated name: the edit succeeds and both stay.
        _edit(client, ids["T3"], "Taken")
        _edit(client, ids["T4"], "Taken")
        assert client.get(f"/v1/tracks/{ids['T4']}").json()["artist"] == "Taken"
        assert _get(client, "Part")["notes"] == "Part"
        assert _get(client, "Taken")["notes"] == "Taken"

        body: dict[str, Any] = {
            "ids": [ids["T6"]],
            "operations": [{"op": "set", "field": "artist", "value": "Bulked"}],
        }
        token = client.post("/v1/tracks/bulk-edit", json=body).json()["planToken"]
        response = client.post(
            "/v1/tracks/bulk-edit",
            json={**body, "dryRun": False, "planToken": token},
        )
        assert response.status_code == 202, response.text
        job = _wait(client, response.json()["jobId"])
        assert job["state"] == "succeeded", job
        assert _get(client, "Bulk")["exists"] is False
        assert _get(client, "Bulked")["notes"] == "Bulk"


def test_s7_4_1_7_rebuild(fixture_library: Fixture) -> None:
    root = fixture_library(_specs("A"))
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _scan(client, app, root)
        _save(client, "A", artistType="solo")

    get_settings().beets_db_path.unlink()
    rebuilt = create_app(runner=FakeRunner())
    with TestClient(rebuilt) as client:
        _scan(client, rebuilt, root)
        assert _get(client, "A")["exists"] is True


def test_s7_4_1_8_permitted_columns() -> None:
    app = create_app(runner=FakeRunner())
    with TestClient(app), closing(sqlite3.connect(get_settings().apollo_db_path)) as db:
        columns = {
            table: {r[1] for r in db.execute(f"PRAGMA table_info({table})")}
            for table in ("artist_annotation", "album_annotation")
        }
    assert columns["artist_annotation"] == {
        "key",
        "display_name",
        "artist_type",
        "sort_name",
        "born",
        "died",
        "country",
        "avatar_path",
        "notes",
        "no_split",
        "updated_at",
    }
    assert columns["album_annotation"] == {
        "album_key",
        "albumartist",
        "album",
        "edition",
        "catalog_number",
        "purchased_at",
        "notes",
        "updated_at",
    }

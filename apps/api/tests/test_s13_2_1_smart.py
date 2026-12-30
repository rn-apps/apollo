"""S13.2.1: smart playlists, which store a query instead of track ids."""

import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from tests.conftest import TrackSpec

_URL = "/v1/playlists"
_TRACKS: list[TrackSpec] = [
    {"title": "One", "artist": "A", "album": "X", "genre": "Jazz", "track": 1},
    {"title": "Two", "artist": "B", "album": "X", "genre": "Rock", "track": 2},
    {"title": "Three", "artist": "C", "album": "X", "genre": "Jazz", "track": 3},
]


def _setup(client: TestClient, app: Any, root: Path) -> list[int]:
    """Scan the library and return the ids of One, Two and Three."""
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
    items = client.get("/v1/tracks").json()["items"]
    ids = {item["title"]: item["id"] for item in items}
    return [ids["One"], ids["Two"], ids["Three"]]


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


def _undo(client: TestClient, batch_id: str) -> None:
    url = f"/v1/audit/batches/{batch_id}/undo"
    plan = client.post(url, json={}).json()
    assert plan["refusals"] == []
    response = client.post(url, json={"dryRun": False, "planToken": plan["planToken"]})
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


def test_s13_2_1_1_create(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        one, two, three = _setup(client, app, root)
        body = {"name": "Jazz", "kind": "smart", "query": "  genres:Jazz  "}
        plan = client.post(_URL, json=body).json()
        assert plan["items"][0]["after"]["kind"] == "smart"
        assert plan["items"][0]["after"]["query"] == "genres:Jazz"
        assert "tracks" not in plan["items"][0]["after"]
        pid = _write(client, "POST", _URL, **body)["playlistId"]

        detail = client.get(f"{_URL}/{pid}").json()
        assert detail["kind"] == "smart"
        assert detail["query"] == "genres:Jazz"
        assert sorted(detail["ids"]) == sorted([one, three])
        assert client.get(_URL).json()["items"][0]["trackCount"] == 2
        tracks = client.get(f"{_URL}/{pid}/tracks", params={"pageSize": 1}).json()
        assert tracks["totalSize"] == 2
        assert tracks["items"][0]["position"] == 1

        app.state.library.submit(lambda lib: lib.get_item(one).remove()).result()
        assert client.get(f"{_URL}/{pid}").json()["ids"] == [three]
        assert client.get(_URL).json()["items"][0]["trackCount"] == 1

        for query in ("year:abc..", "   "):
            refused = client.post(
                _URL, json={"name": "Bad", "kind": "smart", "query": query}
            )
            assert refused.status_code == 422, query
        assert two not in detail["ids"]


def test_s13_2_1_2_invariant(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        one, _two, _three = _setup(client, app, root)
        smart = _write(
            client, "POST", _URL, name="S", kind="smart", query="genres:Jazz"
        )["playlistId"]
        static = _write(client, "POST", _URL, name="M", ids=[one])["playlistId"]
        no_ids = "Smart playlists cannot store track ids"
        no_query = "Static playlists cannot store a query"
        required = "Smart playlists require a query"
        cases: list[tuple[str, str, dict[str, Any], str]] = [
            ("POST", _URL, {"name": "N", "kind": "smart"}, required),
            (
                "POST",
                _URL,
                {"name": "N", "kind": "smart", "query": "x", "ids": [one]},
                no_ids,
            ),
            ("POST", _URL, {"name": "N", "query": "genres:Jazz"}, no_query),
            ("PATCH", f"{_URL}/{smart}", {"ids": [one]}, no_ids),
            ("PATCH", f"{_URL}/{smart}", {"query": " "}, required),
            ("PATCH", f"{_URL}/{static}", {"query": "genres:Jazz"}, no_query),
            ("POST", f"{_URL}/{smart}/tracks", {"ids": [one]}, no_ids),
            ("POST", f"{_URL}/{smart}/tracks/remove", {"ids": [one]}, no_ids),
        ]
        for method, url, body, message in cases:
            response = client.request(method, url, json=body)
            assert response.status_code == 422, (url, body)
            assert response.json()["detail"] == message, (url, body)


def test_s13_2_1_3_edit(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _one, two, _three = _setup(client, app, root)
        pid = _write(client, "POST", _URL, name="S", kind="smart", query="genres:Jazz")[
            "playlistId"
        ]
        url = f"{_URL}/{pid}"

        plan = client.patch(url, json={"query": "genres:Rock"}).json()
        assert plan["items"][0]["before"] == {"query": "genres:Jazz"}
        assert plan["items"][0]["after"] == {"query": "genres:Rock"}
        assert client.patch(url, json={"query": "year:abc.."}).status_code == 422
        batch = _write(client, "PATCH", url, query=" genres:Rock ")["batchId"]
        detail = client.get(url).json()
        assert (detail["query"], detail["ids"]) == ("genres:Rock", [two])

        _undo(client, batch)
        detail = client.get(url).json()
        assert detail["query"] == "genres:Jazz"
        assert len(detail["ids"]) == 2

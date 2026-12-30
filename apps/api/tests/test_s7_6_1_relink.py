"""S7.6.1: the orphan list and relink API."""

import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any
from urllib.parse import quote

from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from tests.conftest import TrackSpec

type Fixture = Callable[[Sequence[TrackSpec]], Path]

_ALBUM = "rock/various/x"
_GONE = "rock/various/xx"
_NAMES = {"albumartist": "Various", "album": "X"}


def _specs() -> list[TrackSpec]:
    return [
        {
            "title": f"T{n}",
            "artist": artist,
            "albumartist": "Various",
            "album": "X",
            "genre": "Rock",
        }
        for n, artist in enumerate(("Host feat. Inside", "Taken"), start=1)
    ]


def _scan(client: TestClient, app: Any, root: Path) -> None:
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()


def _wait(client: TestClient, job_id: str) -> dict[str, Any]:
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        body: dict[str, Any] = client.get(f"/v1/jobs/{job_id}").json()
        if body["state"] in {"succeeded", "failed"}:
            return body
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish")


def _apply_undo(client: TestClient, batch_id: str) -> None:
    url = f"/v1/audit/batches/{batch_id}/undo"
    preview = client.post(url, json={}).json()
    assert preview["refusals"] == []
    response = client.post(
        url, json={"dryRun": False, "planToken": preview["planToken"]}
    )
    assert response.status_code == 202, response.text
    job = _wait(client, response.json()["jobId"])
    assert job["state"] == "succeeded", job
    assert job["result"]["failed"] == []


def _url(kind: str, key: str) -> str:
    return f"/v1/annotations/{kind}s/{quote(key)}"


def _save(client: TestClient, kind: str, key: str, **fields: Any) -> None:
    body = {**(_NAMES if kind == "album" else {}), **fields}
    plan = client.post(_url(kind, key), json=body).json()
    done = client.post(
        _url(kind, key),
        json={**body, "dryRun": False, "planToken": plan["planToken"]},
    )
    assert done.status_code == 200, done.text


def _row(client: TestClient, kind: str, key: str) -> dict[str, Any]:
    """The annotation without its timestamp."""
    response = client.get(_url(kind, key))
    assert response.status_code == 200, response.text
    body = response.json()
    del body["updatedAt"]
    return body


def _relink(
    client: TestClient, kind: str, source: str, target: str, **extra: Any
) -> Any:
    body = {"kind": kind, "fromKey": source, "toKey": target, **extra}
    return client.post("/v1/annotations/relink", json=body)


def _preview(
    client: TestClient, kind: str, source: str, target: str, **extra: Any
) -> dict[str, Any]:
    response = _relink(client, kind, source, target, **extra)
    assert response.status_code == 200, response.text
    return response.json()


def _commit(
    client: TestClient, kind: str, source: str, target: str, **extra: Any
) -> str:
    token = _preview(client, kind, source, target, **extra)["planToken"]
    response = _relink(
        client, kind, source, target, **extra, dryRun=False, planToken=token
    )
    assert response.status_code == 200, response.text
    return str(response.json()["batchId"])


def test_s7_6_1_1_orphans(fixture_library: Fixture) -> None:
    root = fixture_library(_specs())
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _scan(client, app, root)
        _save(client, "artist", "Takem", notes="lost")
        _save(client, "artist", "Inside", notes="split")
        _save(client, "artist", "Taken", notes="here")
        _save(client, "album", _GONE, edition="Deluxe")
        _save(client, "album", _ALBUM, notes="here")

        response = client.get("/v1/annotations/orphans")
        assert response.status_code == 200, response.text
        artist, album = response.json()["items"]

        assert (artist["kind"], artist["key"], artist["name"]) == (
            "artist",
            "takem",
            "Takem",
        )
        assert artist["annotation"] == {"notes": "lost"}
        scores = [s["score"] for s in artist["suggestions"]]
        assert len(scores) == 5
        assert scores == sorted(scores, reverse=True)
        best = artist["suggestions"][0]
        assert (best["key"], best["name"], best["annotated"]) == (
            "taken",
            "Taken",
            True,
        )

        assert (album["kind"], album["key"]) == ("album", _GONE)
        assert album["name"] == "Various — X"
        assert album["annotation"] == {"edition": "Deluxe"}
        assert [
            (s["key"], s["name"], s["annotated"]) for s in album["suggestions"]
        ] == [(_ALBUM, "Various — X", True)]


def test_s7_6_1_2_move(fixture_library: Fixture) -> None:
    root = fixture_library(_specs())
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _scan(client, app, root)
        for kind, source, target, names in (
            ("artist", "takem", "taken", ("Takem", "Taken")),
            ("album", _GONE, _ALBUM, ("Various — X", "Various — X")),
        ):
            _save(client, kind, "Takem" if kind == "artist" else source, notes="n")
            before = _row(client, kind, source)
            absent = _row(client, kind, target)

            plan = _preview(client, kind, source, target)
            assert plan["refusals"] == []
            assert plan["affected"] == 1
            item = plan["items"][0]
            assert (item["before"]["name"], item["after"]["name"]) == names
            assert _row(client, kind, source) == before

            batch = _commit(client, kind, source, target)
            assert _row(client, kind, source)["exists"] is False
            moved = _row(client, kind, target)
            assert (moved["exists"], moved["notes"]) == (True, "n")

            _apply_undo(client, batch)
            assert _row(client, kind, source) == before
            assert _row(client, kind, target)["exists"] is absent["exists"]


def test_s7_6_1_3_strategies(fixture_library: Fixture) -> None:
    root = fixture_library(_specs())
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _scan(client, app, root)
        _save(client, "artist", "Takem", artistType="band", born="1900", notes="src")
        _save(client, "artist", "Taken", country="US", notes="dst")
        source = _row(client, "artist", "takem")
        target = _row(client, "artist", "taken")

        plan = _preview(client, "artist", "takem", "taken")
        assert plan["items"] == []
        assert [(r["code"], r["message"]) for r in plan["refusals"]] == [
            ("target-exists", "Artist: Taken already has an annotation")
        ]
        response = _relink(
            client,
            "artist",
            "takem",
            "taken",
            dryRun=False,
            planToken=plan["planToken"],
        )
        assert response.status_code == 409, response.text
        assert response.json()["type"] != "/problems/plan-stale"

        replaced = {**source, "key": "taken", "displayName": "Taken"}
        merged = {
            **target,
            "artistType": "band",
            "born": "1900",
            "noSplit": True,
        }
        for strategy, expected in (
            ("merge", merged),
            ("keep_target", target),
            ("keep_source", replaced),
        ):
            batch = _commit(client, "artist", "takem", "taken", strategy=strategy)
            assert _row(client, "artist", "takem")["exists"] is False, strategy
            assert _row(client, "artist", "taken") == expected, strategy
            _apply_undo(client, batch)
            assert _row(client, "artist", "takem") == source, strategy
            assert _row(client, "artist", "taken") == target, strategy


def test_s7_6_1_4_bad_target(fixture_library: Fixture) -> None:
    root = fixture_library(_specs())
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _scan(client, app, root)
        _save(client, "artist", "Takem", notes="lost")
        for target in ("nobody", "takem"):
            response = _relink(client, "artist", "takem", target)
            assert response.status_code == 422, response.text
        assert _relink(client, "artist", "nobody", "taken").status_code == 404

"""S9.5.1: the proposals accept route."""

from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from mediafile import MediaFile
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from tests.test_s8_1_1_inbox import (
    Build,
    _client,  # pyright: ignore[reportPrivateUsage]
    _stage,  # pyright: ignore[reportPrivateUsage]
    _tag,  # pyright: ignore[reportPrivateUsage]
)
from tests.test_s14_2_1_undo import (
    _entries,  # pyright: ignore[reportPrivateUsage]
    _undo,  # pyright: ignore[reportPrivateUsage]
    _wait,  # pyright: ignore[reportPrivateUsage]
)

_NAMES = ["a/1.mp3", "a/2.mp3"]


def _spec(title: str) -> Any:
    return {"title": title, "artist": "A", "album": "X", "genre": "Rock"}


def _items(changes: Mapping[str, Mapping[str, Any]]) -> list[dict[str, Any]]:
    return [{"target": t, "changes": c} for t, c in changes.items()]


def _accept(client: TestClient, items: list[dict[str, Any]], **body: Any) -> Any:
    return client.post("/v1/proposals/accept", json={"items": items, **body})


def _dry_run(client: TestClient, items: list[dict[str, Any]]) -> dict[str, Any]:
    response = _accept(client, items)
    assert response.status_code == 200, response.text
    return response.json()


def _apply(client: TestClient, items: list[dict[str, Any]], token: str) -> Any:
    return _accept(client, items, dryRun=False, planToken=token)


def _job(client: TestClient, response: Any) -> dict[str, Any]:
    assert response.status_code == 202, response.text
    job = _wait(client, response.json()["jobId"])
    assert job["state"] == "succeeded", job
    return job["result"]


def _undone(client: TestClient, batch_id: str) -> None:
    token = _undo(client, batch_id).json()["planToken"]
    result = _job(client, _undo(client, batch_id, dryRun=False, planToken=token))
    assert result["failed"] == []


@contextmanager
def _scanned(root: Path) -> Iterator[tuple[TestClient, Any, dict[str, Any]]]:
    """Scan `root` and yield the tracks by title."""
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        items = client.get("/v1/tracks").json()["items"]
        yield client, app, {i["title"]: i for i in items}


def _titles(inbox: Path) -> list[str]:
    return [MediaFile(str(inbox / name)).title for name in _NAMES]


_STAGED = {"inbox:a/1.mp3": {"title": "One"}, "inbox:a/2.mp3": {"title": "Two"}}


def test_s9_5_1_1_inbox(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, _NAMES)
    before = [(inbox / name).read_bytes() for name in _NAMES]
    items = _items(_STAGED)
    with _client() as client:
        plan = _dry_run(client, items)
        assert [(i["path"], i["before"], i["after"]) for i in plan["items"]] == [
            ("a/1.mp3", {"title": "t0"}, {"title": "One"}),
            ("a/2.mp3", {"title": "t1"}, {"title": "Two"}),
        ]
        assert plan["affected"] == 2
        assert plan["refusals"] == []
        assert plan["truncated"] is False
        assert [(inbox / name).read_bytes() for name in _NAMES] == before

        response = _apply(client, items, plan["planToken"])
        assert response.status_code == 200, response.text
        done = response.json()
        assert (done["changed"], done["failed"]) == (2, [])
        assert _titles(inbox) == ["One", "Two"]
        assert len(_entries(client, client.app, done["batchId"])) == 2


def test_s9_5_1_2_tracks(fixture_library: Build) -> None:
    root = fixture_library([_spec("t0"), _spec("t1")])
    with _scanned(root) as (client, app, tracks):
        items = _items(
            {
                f"track:{tracks['t0']['id']}": {"title": "One"},
                f"track:{tracks['t1']['id']}": {"title": "Two"},
            }
        )
        plan = _dry_run(client, items)
        assert plan["affected"] == 2
        assert [i["after"] for i in plan["items"]] == [
            {"title": "One"},
            {"title": "Two"},
        ]
        assert all(i["relocation"] for i in plan["items"])

        result = _job(client, _apply(client, items, plan["planToken"]))
        assert (result["changed"], result["failed"]) == (2, [])
        jobs = client.get("/v1/jobs").json()["items"]
        assert [j["type"] for j in jobs] == ["bulk_edit"]
        for old, new in (("t0", "One"), ("t1", "Two")):
            path = Path(client.get(f"/v1/tracks/{tracks[old]['id']}").json()["path"])
            assert path.stem == new
            assert MediaFile(str(path)).title == new
            assert not Path(tracks[old]["path"]).exists()
        assert _entries(client, app, result["batchId"])


def test_s9_5_1_3_skipped(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, _NAMES)
    (inbox / "bad.mp3").write_text("this is text")
    items = _items(
        {
            "inbox:bad.mp3": {"title": "x"},
            "inbox:gone.mp3": {"title": "x"},
            **_STAGED,
        }
    )
    with _client() as client:
        plan = _dry_run(client, items)
        assert plan["affected"] == 2
        assert plan["refusals"] == [
            {
                "target": "inbox:bad.mp3",
                "code": "unreadable",
                "message": "inbox file bad.mp3 cannot be read",
            },
            {
                "target": "inbox:gone.mp3",
                "code": "missing",
                "message": "inbox file gone.mp3 not found",
            },
        ]
        response = _apply(client, items, plan["planToken"])
        assert response.status_code == 200, response.text
        done = response.json()
        assert done["changed"] == 2
        assert [f["path"] for f in done["failed"]] == ["bad.mp3", "gone.mp3"]
        assert _titles(inbox) == ["One", "Two"]

    root = fixture_library([_spec("k0"), _spec("k1")])
    with _scanned(root) as (client, _, tracks):
        Path(tracks["k1"]["path"]).unlink()
        items = _items(
            {
                "track:999999": {"title": "x"},
                f"track:{tracks['k1']['id']}": {"title": "x"},
                f"track:{tracks['k0']['id']}": {"title": "One"},
            }
        )
        plan = _dry_run(client, items)
        assert plan["affected"] == 1
        assert [(r["id"], r["code"]) for r in plan["refusals"]] == [
            (999999, "missing"),
            (tracks["k1"]["id"], "file-missing"),
        ]
        assert plan["refusals"][0]["message"] == "track 999999 not found"
        result = _job(client, _apply(client, items, plan["planToken"]))
        assert result["changed"] == 1


def test_s9_5_1_4_stale(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, _NAMES)
    items = _items(_STAGED)
    with _client() as client:
        token = _dry_run(client, items)["planToken"]
        _tag(inbox / "a/2.mp3", artist="Changed")
        before = [(inbox / name).read_bytes() for name in _NAMES]
        response = _apply(client, items, token)
        assert response.status_code == 409, response.text
        assert response.json()["type"] == "/problems/plan-stale"
        assert [(inbox / name).read_bytes() for name in _NAMES] == before

    root = fixture_library([_spec("k0")])
    with _scanned(root) as (client, _, tracks):
        path = Path(tracks["k0"]["path"])
        items = _items({f"track:{tracks['k0']['id']}": {"title": "One"}})
        token = _dry_run(client, items)["planToken"]
        _tag(path, artist="Changed")
        before_bytes = path.read_bytes()
        response = _apply(client, items, token)
        assert response.status_code == 409, response.text
        assert response.json()["type"] == "/problems/plan-stale"
        assert path.read_bytes() == before_bytes
        assert client.get("/v1/jobs").json()["items"] == []


def test_s9_5_1_5_invalid() -> None:
    one = {"title": "x"}
    cases: list[tuple[dict[str, Any], str]] = [
        ({"a.mp3": one}, "/items/0/target"),
        ({"track:01": one}, "/items/0/target"),
        ({"inbox:a.mp3": one, "track:1": one}, "/items"),
        ({"inbox:a.mp3": {"mood": "calm"}}, "/items/0/changes/mood"),
        ({"inbox:a.mp3": {"bogus": "x"}}, "/items/0/changes/bogus"),
        ({"track:1": {"path": "x"}}, "/items/0/changes/path"),
        ({"track:1": {"year": "x"}}, "/items/0/changes/year"),
    ]
    with _client() as client:
        for changes, pointer in cases:
            response = _accept(client, _items(changes))
            assert response.status_code == 422, response.text
            (error,) = response.json()["errors"]
            assert error["pointer"].endswith(pointer), error
        repeated = _items({"track:1": one}) * 2
        response = _accept(client, repeated)
        assert response.status_code == 422, response.text
        assert response.json()["errors"] == [
            {"pointer": "/items/1/target", "detail": "is repeated"}
        ]
        assert _accept(client, []).status_code == 422
        assert _accept(client, _items({"track:1": {}})).status_code == 422


def test_s9_5_1_6_undo(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, _NAMES)
    items = _items(_STAGED)
    with _client() as client:
        token = _dry_run(client, items)["planToken"]
        batch = _apply(client, items, token).json()["batchId"]
        _undone(client, batch)
        assert _titles(inbox) == ["t0", "t1"]

    root = fixture_library([_spec("k0"), _spec("k1")])
    with _scanned(root) as (client, _, tracks):
        items = _items(
            {
                f"track:{tracks['k0']['id']}": {"title": "One"},
                f"track:{tracks['k1']['id']}": {"title": "Two"},
            }
        )
        token = _dry_run(client, items)["planToken"]
        batch = _job(client, _apply(client, items, token))["batchId"]
        _undone(client, batch)
        for title in ("k0", "k1"):
            path = Path(tracks[title]["path"])
            assert MediaFile(str(path)).title == title

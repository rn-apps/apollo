"""S6.2.1: the bulk edit dry run."""

import os
import shutil
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest
from beets.library import Library
from beets.util import bytestring_path
from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from tests.conftest import TrackSpec

type Fixture = Callable[[Sequence[TrackSpec]], Path]


def _specs(*titles: str) -> list[TrackSpec]:
    return [
        {"title": title, "artist": "Z", "album": "A", "genre": "Rock"}
        for title in titles
    ]


@contextmanager
def _scanned(
    root: Path, values: dict[str, dict[str, Any]] | None = None
) -> Iterator[tuple[TestClient, Any, dict[str, int]]]:
    """Scan `root`, set per-title values on the actor, and yield ids by title."""

    def prepare(lib: Library) -> dict[str, int]:
        ids: dict[str, int] = {}
        for item in lib.items():
            for name, value in (values or {}).get(item.title, {}).items():
                item[name] = value
            item.store()
            ids[item.title] = item.id
        return ids

    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        yield client, app, app.state.library.submit(prepare).result()


def _post(client: TestClient, ids: Sequence[int], *ops: dict[str, Any]) -> Any:
    return client.post(
        "/v1/tracks/bulk-edit", json={"ids": list(ids), "operations": list(ops)}
    )


def _plan(client: TestClient, ids: Sequence[int], *ops: dict[str, Any]) -> Any:
    response = _post(client, ids, *ops)
    assert response.status_code == 200, response.text
    return response.json()


def _op(op: str, field: str, **rest: Any) -> dict[str, Any]:
    return {"op": op, "field": field, **rest}


_GENRES = {"genres": ["Jazz", "Blues"]}


@pytest.mark.parametrize(
    ("values", "op", "before", "after"),
    [
        ({}, _op("set", "title", value="New"), {"title": "t0"}, {"title": "New"}),
        (_GENRES, _op("delete", "genres"), _GENRES, {"genres": []}),
        ({}, _op("delete", "artist"), {"artist": "Z"}, {"artist": None}),
        ({"comp": True}, _op("delete", "comp"), {"comp": True}, {"comp": False}),
        (
            _GENRES,
            _op("append", "genres", value="Soul"),
            _GENRES,
            {"genres": ["Jazz", "Blues", "Soul"]},
        ),
        (_GENRES, _op("append", "genres", value="Jazz"), None, None),
        (
            _GENRES,
            _op("remove", "genres", value="Jazz"),
            _GENRES,
            {"genres": ["Blues"]},
        ),
        (
            {},
            _op("replace", "artist", find="Z", replace="Y"),
            {"artist": "Z"},
            {"artist": "Y"},
        ),
        (
            _GENRES,
            _op("replace", "genres", find="Blu", replace="New Blu"),
            _GENRES,
            {"genres": ["Jazz", "New Blues"]},
        ),
        (
            {},
            _op("replace", "artist", find="(Z)", replace=r"\1-x", regex=True),
            {"artist": "Z"},
            {"artist": "Z-x"},
        ),
    ],
)
def test_s6_2_1_1_each_op(
    fixture_library: Fixture,
    values: dict[str, Any],
    op: dict[str, Any],
    before: dict[str, Any] | None,
    after: dict[str, Any] | None,
) -> None:
    root = fixture_library(_specs("t0"))
    with _scanned(root, {"t0": values}) as (client, _, ids):
        listed = client.get("/v1/tracks").json()
        path = Path(listed["items"][0]["path"])
        content = path.read_bytes()
        body = _plan(client, [ids["t0"]], op)
        if after is None:
            assert body["items"] == []
            assert body["affected"] == 0
        else:
            (item,) = body["items"]
            assert item["before"] == before
            assert item["after"] == after
            assert body["affected"] == 1
        assert path.read_bytes() == content
        assert client.get("/v1/tracks").json() == listed


def test_s6_2_1_1b_order(fixture_library: Fixture) -> None:
    root = fixture_library(_specs("t0"))
    with _scanned(root, {"t0": {"genres": ["Jazz"]}}) as (client, _, ids):
        body = _plan(
            client,
            [ids["t0"]],
            _op("append", "genres", value="Blues"),
            _op("replace", "genres", find="Blues", replace="Soul"),
        )
        assert body["items"][0]["after"] == {"genres": ["Jazz", "Soul"]}


_SET = _op("set", "mood", value="m")


@pytest.mark.parametrize(
    "extra",
    [
        {"operations": [_op("append", "title", value="x")]},
        {"operations": [_op("replace", "year", find="1", replace="2")]},
        {"operations": [_op("replace", "title", find="(", replace="", regex=True)]},
        {"operations": [_op("set", "arrangers", value=["x"])]},
        {"operations": [_op("set", "title", value="")]},
        {"operations": [_op("set", "genres", value=["Jazz", " "])]},
        {"operations": [_op("replace", "title", find="", replace="x")]},
        {"operations": [_op("replace", "title", find="a", replace="\\9", regex=True)]},
        {"operations": [_SET] * 51},
        {"operations": []},
        {"operations": [_SET], "dryRun": False},
    ],
    ids=[
        "append-text",
        "replace-integer",
        "bad-regex",
        "set-read-only",
        "set-blank-text",
        "set-blank-entry",
        "empty-find",
        "bad-template",
        "too-many",
        "none",
        "apply",
    ],
)
def test_s6_2_1_2_validation(extra: dict[str, Any]) -> None:
    with TestClient(create_app(runner=FakeRunner())) as client:
        response = client.post("/v1/tracks/bulk-edit", json={"ids": [1], **extra})
        assert response.status_code == 422, response.text
        problem = response.json()
        assert problem["type"] == "/problems/validation-error"
        if extra["operations"] == [_op("append", "title", value="x")]:
            pointer = problem["errors"][0]["pointer"]
            assert pointer.split("/")[-3:] == ["operations", "0", "field"]


def test_s6_2_1_3_truncated(fixture_library: Fixture) -> None:
    root = fixture_library(_specs("t0"))

    def copies(lib: Library) -> list[int]:
        (item,) = lib.items()
        source = Path(os.fsdecode(item.path))
        for n in range(1, 250):
            path = source.with_name(f"t{n}{source.suffix}")
            shutil.copy(source, path)
            copy = item.copy()
            copy.title = f"t{n}"
            copy.path = bytestring_path(str(path))
            lib.add(copy)
        return [i.id for i in lib.items()]

    with _scanned(root) as (client, app, _):
        ids = app.state.library.submit(copies).result()
        body = _plan(client, ids, _SET)
        assert body["affected"] == 250
        assert len(body["items"]) == 200
        assert body["truncated"] is True


def test_s6_2_1_4_untouched_unchanged(fixture_library: Fixture) -> None:
    root = fixture_library(_specs("t0", "t1"))
    with _scanned(root, {"t1": {"artist": "Y"}}) as (client, _, ids):
        body = _plan(client, list(ids.values()), _op("set", "artist", value="Z"))
        assert body["affected"] == 1
        assert [item["id"] for item in body["items"]] == [ids["t1"]]
        assert body["truncated"] is False


def test_s6_2_1_5_refusals(fixture_library: Fixture) -> None:
    root = fixture_library(_specs("t0", "t1"))
    with _scanned(root) as (client, _, ids):
        next(root.rglob("t0.mp3")).unlink()
        body = _plan(client, [ids["t0"], ids["t1"]], _SET)
        assert body["affected"] == 1
        assert [item["id"] for item in body["items"]] == [ids["t1"]]
        assert body["refusals"] == [
            {
                "id": ids["t0"],
                "code": "file-missing",
                "message": f"track {ids['t0']} has no file on disk",
            }
        ]


@pytest.mark.parametrize(
    ("titles", "op"),
    [
        (("t0", "t1"), _op("set", "title", value="Same")),
        (("abc1", "ABC2"), _op("replace", "title", find=r"\d", replace="", regex=True)),
    ],
    ids=["set", "case-only"],
)
def test_s6_2_1_6_same_destination(
    fixture_library: Fixture, titles: tuple[str, str], op: dict[str, Any]
) -> None:
    root = fixture_library(_specs(*titles))
    with _scanned(root) as (client, _, ids):
        first, second = ids[titles[0]], ids[titles[1]]
        body = _plan(client, [first, second], op)
        assert body["affected"] == 1
        assert [item["id"] for item in body["items"]] == [first]
        (refusal,) = body["refusals"]
        assert refusal["id"] == second
        assert refusal["code"] == "destination-exists"
        assert refusal["message"].startswith("another track in this edit moves to ")


def test_s6_2_1_7_token(fixture_library: Fixture) -> None:
    root = fixture_library(_specs("t0"))
    with _scanned(root) as (client, _, ids):
        token = _plan(client, [ids["t0"]], _SET)["planToken"]
        assert _plan(client, [ids["t0"]], _SET)["planToken"] == token
        path = next(root.rglob("t0.mp3"))
        stat = path.stat()
        os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))
        assert _plan(client, [ids["t0"]], _SET)["planToken"] != token

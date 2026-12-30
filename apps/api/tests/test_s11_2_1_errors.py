"""S11.2.1: the errors list and summary, answered from `track_check` alone."""

from typing import Any

from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from tests.test_s11_1_1_checks import (
    Build,
    _complete,
    _file,
    _ids,
    _index,
    _run,
    _spec,
)

_NO_RULES = {
    "missing-tags": 0,
    "path-mismatch": 0,
    "unreadable": 0,
    "file-missing": 0,
    "audio": 0,
}


def _titles(body: Any) -> list[str]:
    return [i["track"]["title"] for i in body["items"]]


def test_s11_2_1_1_list(fixture_library: Build) -> None:
    root = fixture_library([_spec("Good"), _spec("Bare"), _spec("Junk"), _spec("Gone")])
    for title in ("Good", "Junk", "Gone"):
        _complete(_file(root, title))
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        ids = _ids(client)
        _file(root, "Junk").write_bytes(b"not audio")
        _file(root, "Gone").unlink()
        _run(client, "check")
        response = client.get("/v1/errors")
        assert response.status_code == 200, response.text
        body = response.json()
        items = body["items"]
        assert [i["track"]["id"] for i in items] == sorted(
            ids[t] for t in ("Bare", "Junk", "Gone")
        )
        assert body["totalSize"] == 3
        assert body["nextPageToken"] is None
        found = {i["track"]["title"]: i for i in items}
        assert found["Bare"]["rules"] == ["missing-tags"]
        assert found["Bare"]["check"]["missing"] == ["composers", "language"]
        assert found["Junk"]["rules"] == ["unreadable"]
        assert found["Gone"]["rules"] == ["file-missing"]
        assert found["Gone"]["check"]["failedChecks"] == ["file_missing"]


def test_s11_2_1_2_filter(fixture_library: Build) -> None:
    root = fixture_library(
        [_spec("Bare"), _spec("Crude"), _spec("Astray"), _spec("Else", album="Y")]
    )
    _complete(_file(root, "Astray"), albumartist="Other")
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        _run(client, "check")

        def get(**params: Any) -> Any:
            response = client.get("/v1/errors", params=params)
            assert response.status_code == 200, response.text
            return response.json()

        missing = get(rule="missing-tags", sort="title+")
        assert _titles(missing) == ["Bare", "Crude", "Else"]
        assert missing["totalSize"] == 3
        assert get(rule="path-mismatch")["items"][0]["rules"] == ["path-mismatch"]
        album = get(q="album:X", sort="title-")
        assert _titles(album) == ["Crude", "Bare", "Astray"]
        assert album["totalSize"] == 3

        query = {"rule": "missing-tags", "q": "album:X", "sort": "title-"}
        first = get(**query, pageSize=1)
        assert (_titles(first), first["totalSize"]) == (["Crude"], 2)
        token = first["nextPageToken"]
        second = get(**query, pageSize=1, pageToken=token)
        assert _titles(second) == ["Bare"]
        assert second["nextPageToken"] is None

        other = {**query, "rule": "path-mismatch", "pageToken": token}
        assert client.get("/v1/errors", params=other).status_code == 400


def test_s11_2_1_3_summary(fixture_library: Build) -> None:
    root = fixture_library([_spec("Good"), _spec("Bare"), _spec("Astray")])
    _complete(_file(root, "Good"))
    _complete(_file(root, "Astray"), albumartist="Other")
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        response = client.get("/v1/errors/summary")
        assert response.status_code == 200, response.text
        assert response.json() == {
            "total": 0,
            "rules": _NO_RULES,
            "checked": 0,
            "stale": 3,
            "checkedAt": None,
        }
        _run(client, "check")
        body = client.get("/v1/errors/summary").json()
        assert body.pop("checkedAt") is not None
        assert body == {
            "total": 2,
            "rules": {**_NO_RULES, "missing-tags": 1, "path-mismatch": 1},
            "checked": 3,
            "stale": 0,
        }


def test_s11_2_1_4_no_file_reads(fixture_library: Build) -> None:
    root = fixture_library([_spec("Good"), _spec("Bare")])
    _complete(_file(root, "Good"))
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        _run(client, "check")
        listed = client.get("/v1/errors")
        summary = client.get("/v1/errors/summary")
        assert listed.status_code == summary.status_code == 200
        for title in ("Good", "Bare"):
            _file(root, title).unlink()
        assert client.get("/v1/errors").json() == listed.json()
        assert client.get("/v1/errors/summary").json() == summary.json()

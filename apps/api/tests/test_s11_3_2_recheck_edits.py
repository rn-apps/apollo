"""S11.3.2: an edit rechecks the tracks it changed."""

import logging
from typing import Any

import pytest
from fastapi.testclient import TestClient
from mediafile import MediaFile
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from tests.test_s6_2_2_bulk_edit_job import _set, _submit, _wait
from tests.test_s6_4_1_clean_tags import _apply, _dirty_mp3
from tests.test_s11_1_1_checks import (
    Build,
    _complete,
    _file,
    _ids,
    _index,
    _rows,
    _run,
    _spec,
)


def _errors(client: TestClient) -> list[dict[str, Any]]:
    return client.get("/v1/errors").json()["items"]


def _failing(client: TestClient) -> list[str]:
    return sorted(i["track"]["title"] for i in _errors(client))


def _patch(client: TestClient, track_id: int, language: str) -> Any:
    url = f"/v1/tracks/{track_id}"
    body = {"changes": {"language": language}}
    preview = client.patch(url, json=body)
    assert preview.status_code == 200, preview.text
    token = preview.json()["planToken"]
    return client.patch(url, json={**body, "dryRun": False, "planToken": token})


def _bulk_language(client: TestClient, ids: list[int]) -> dict[str, Any]:
    body = {"ids": ids, "operations": _set("language", "eng")}
    return _wait(client, _submit(client, **body))


def test_s11_3_2_1_bulk_edit(fixture_library: Build) -> None:
    root = fixture_library([_spec("One"), _spec("Two"), _spec("Other")])
    for title in ("One", "Two"):
        _complete(_file(root, title), language=None)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        _run(client, "check")
        ids = _ids(client)
        before = _rows(client, app)[ids["Other"]]
        job = _bulk_language(client, [ids["One"], ids["Two"]])
        assert job["state"] == "succeeded", job
        assert _failing(client) == ["Other"]
        after = _rows(client, app)[ids["Other"]]
        assert (after.check, after.checked_at) == (before.check, before.checked_at)


def test_s11_3_2_2_single_edit(fixture_library: Build) -> None:
    root = fixture_library([_spec("One"), _spec("Two"), _spec("Other")])
    for title in ("One", "Two"):
        _complete(_file(root, title), language=None)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        _run(client, "check")
        ids = _ids(client)
        for title in ("One", "Two"):
            response = _patch(client, ids[title], "eng")
            assert response.status_code == 200, response.text
            assert title not in _failing(client)
        assert _failing(client) == ["Other"]


def test_s11_3_2_2_clean_tags(fixture_library: Build) -> None:
    root = fixture_library([_spec("One")])
    path = _file(root, "One")
    _complete(path)
    _dirty_mp3(path)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        _run(client, "check")
        track_id = _ids(client)["One"]
        before = _rows(client, app)[track_id].checked_at
        _apply(client, track_id)
        assert _rows(client, app)[track_id].checked_at > before


def test_s11_3_2_3_still_failing(fixture_library: Build) -> None:
    root = fixture_library([_spec("One")])
    _complete(_file(root, "One"), language=None, title=None)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        _run(client, "check")
        [track] = client.get("/v1/tracks").json()["items"]
        job = _bulk_language(client, [track["id"]])
        assert job["state"] == "succeeded", job
        [item] = _errors(client)
        assert item["check"]["missing"] == ["title"]


def test_s11_3_2_4_check_fails(
    fixture_library: Build,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    root = fixture_library([_spec("One"), _spec("Two")])
    for title in ("One", "Two"):
        _complete(_file(root, title), language=None)
    app = create_app(runner=FakeRunner())

    async def boom(*args: Any, **kwargs: Any) -> int:
        raise RuntimeError("boom")

    with TestClient(app) as client:
        _index(app, root)
        _run(client, "check")
        ids = _ids(client)
        monkeypatch.setattr("apollo_api.workflows.checks.check_tracks", boom)
        # App startup replaces the root handlers, so capture on the logger itself.
        logger = logging.getLogger("apollo.checks")
        monkeypatch.setattr(logger, "handlers", [caplog.handler])
        job = _bulk_language(client, [ids["One"]])
        assert job["state"] == "succeeded", job
        assert _patch(client, ids["Two"], "eng").status_code == 200
        for title in ("One", "Two"):
            assert MediaFile(str(_file(root, title))).language == "eng"
    assert any(
        r.name == "apollo.checks"
        and r.levelname == "WARNING"
        and r.getMessage().startswith("recheck failed")
        for r in caplog.records
    )

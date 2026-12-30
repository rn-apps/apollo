"""S11.3.3: undo, media changes and promotion recheck the tracks they touched."""

from collections.abc import Sequence
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from apollo_api.app import create_app
from apollo_api.workflows import checks
from tests.audio_tools import AudioRunner
from tests.test_s6_2_2_bulk_edit_job import _set, _submit, _wait
from tests.test_s7_1_1_artwork_write import PNG, _apply_put
from tests.test_s7_2_1_album_artwork import _run as _album_artwork
from tests.test_s7_3_1_inbox_artwork import _put as _inbox_put
from tests.test_s8_1_1_inbox import _client, _stage
from tests.test_s8_4_1_promote_plan import _complete as _inbox_complete
from tests.test_s8_4_2_promote_job import _run as _promote_run
from tests.test_s10_1_1_trim import _staged, _track, _trim
from tests.test_s10_2_1_replace import _replace, _source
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
from tests.test_s14_2_1_undo import _apply, _setup


def fresh(client: TestClient, app: Any, track_id: int) -> bool:
    """Say whether the saved row matches the track's file as it is now."""
    row = _rows(client, app)[track_id]
    path = client.get(f"/v1/tracks/{track_id}").json()["path"]
    return (row.path, row.mtime) == (path, Path(path).stat().st_mtime)


def checked_at(client: TestClient, app: Any, track_id: int) -> Any:
    return _rows(client, app)[track_id].checked_at


def _change(client: TestClient, kind: str, track_id: int, sources: Path) -> str:
    """Apply one media change to the track and return its batch id."""
    if kind == "artwork":
        return str(_apply_put(client, track_id, PNG)["batchId"])
    if kind == "album-artwork":
        (album,) = client.get("/v1/albums").json()["items"]
        return str(_album_artwork(client, album["id"], PNG)["result"]["batchId"])
    url = f"/v1/tracks/{track_id}/{kind}"
    if kind == "trim":
        job = _trim(client, url, startSeconds=2, endSeconds=8)
    else:
        source = _source(sources, "better.flac")
        job = _replace(client, url, sourcePath=str(source))
    assert job["state"] == "succeeded", job
    return str(job["result"]["batchId"])


def test_s11_3_3_1_undo(fixture_library: Build) -> None:
    root = fixture_library([_spec("One"), _spec("Two")])
    for title in ("One", "Two"):
        _complete(_file(root, title), language=None)
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        _index(app, root)
        _run(client, "check")
        ids = list(_ids(client).values())
        job = _wait(
            client, _submit(client, ids=ids, operations=_set("language", "eng"))
        )
        assert job["state"] == "succeeded", job
        assert _apply(client, job["result"]["batchId"])["state"] == "succeeded"
        errors = client.get("/v1/errors").json()["items"]
        assert sorted(i["track"]["title"] for i in errors) == ["One", "Two"]
        assert [i["check"]["missing"] for i in errors] == [["language"]] * 2


@pytest.mark.parametrize("kind", ["trim", "replace", "artwork"])
def test_s11_3_3_1_undo_media(
    fixture_library: Build, tmp_path: Path, kind: str
) -> None:
    root = _track(fixture_library)
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        track_id, _ = _setup(client, app, root)
        _run(client, "check")
        batch = _change(client, kind, track_id, tmp_path / "sources")
        before = checked_at(client, app, track_id)
        assert _apply(client, batch)["state"] == "succeeded"
        assert checked_at(client, app, track_id) > before


@pytest.mark.parametrize("kind", ["trim", "replace", "artwork", "album-artwork"])
def test_s11_3_3_2_media(fixture_library: Build, tmp_path: Path, kind: str) -> None:
    root = _track(fixture_library)
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        track_id, _ = _setup(client, app, root)
        _run(client, "check")
        _change(client, kind, track_id, tmp_path / "sources")
        assert fresh(client, app, track_id)


def test_s11_3_3_3_promote(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["a.mp3"])
    _inbox_complete(inbox / "a.mp3")
    with _client() as client:
        app: Any = client.app
        result = _promote_run(client, ["a.mp3"])
        (track_id,) = _ids(client).values()
        assert _rows(client, app)[track_id].failed_checks == []
        assert client.get("/v1/errors/summary").json()["checked"] == 1
        assert _apply(client, result["batchId"])["state"] == "succeeded"
        assert client.get("/v1/errors/summary").json()["checked"] == 0


def test_s11_3_3_4_staged(
    fixture_library: Build, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _staged(fixture_library)
    root = _track(fixture_library)
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        track_id, _ = _setup(client, app, root)
        _run(client, "check")
        calls: list[list[int]] = []
        real = checks.check_tracks

        async def spy(ids: Sequence[int], **kwargs: Any) -> int:
            calls.append(list(ids))
            return await real(ids, **kwargs)

        monkeypatch.setattr("apollo_api.workflows.checks.check_tracks", spy)
        _apply_put(client, track_id, PNG)  # the control: a library track
        job = _trim(
            client, "/v1/inbox/trim", path="a.mp3", startSeconds=2, endSeconds=8
        )
        assert job["state"] == "succeeded", job
        source = _source(tmp_path / "sources", "new.mp3", 6)
        job = _replace(
            client,
            "/v1/inbox/replace",
            path="a.mp3",
            sourcePath=str(source),
            force=True,
        )
        assert job["state"] == "succeeded", job
        plan = _inbox_put(client, PNG, path="a.mp3")
        assert plan.status_code == 200, plan.text
        done = _inbox_put(
            client,
            PNG,
            path="a.mp3",
            dryRun="false",
            planToken=plan.json()["planToken"],
        )
        assert done.status_code == 200, done.text
        assert calls == [[track_id]]

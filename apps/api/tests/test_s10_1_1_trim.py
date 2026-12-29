"""S10.1.1: trim a library track or a staged file."""

import os
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from mediafile import MediaFile
from rn_forge.commons.runtime.commands import CommandResult

from apollo_api.app import create_app
from tests.audio_tools import AudioRunner, long_audio
from tests.conftest import TrackSpec
from tests.test_s8_1_1_inbox import _stage  # pyright: ignore[reportPrivateUsage]
from tests.test_s14_2_1_undo import (
    _apply,  # pyright: ignore[reportPrivateUsage]
    _entries,  # pyright: ignore[reportPrivateUsage]
    _setup,  # pyright: ignore[reportPrivateUsage]
    _wait,  # pyright: ignore[reportPrivateUsage]
)

Build = Callable[[Sequence[TrackSpec]], Path]


def _track(fixture_library: Build, ext: str = "mp3") -> Path:
    """Build a library of one 12 s track with a title and two genres."""
    root = fixture_library(
        [{"title": "One", "artist": "A", "album": "X", "genre": "Rock", "ext": ext}]
    )
    long_audio(
        root / "Rock" / "A" / "X" / f"One.{ext}",
        title="One",
        artist="A",
        albumartist="A",
        album="X",
        genres=["Rock", "Pop"],
    )
    return root


def _staged(fixture_library: Build) -> Path:
    """Stage one 12 s file as `a.mp3`."""
    path = _stage(fixture_library, ["a.mp3"]) / "a.mp3"
    long_audio(path, title="Staged")
    return path


def _preview(client: TestClient, url: str, **body: Any) -> Any:
    return client.post(url, json=body)


def _trim(client: TestClient, url: str, **body: Any) -> dict[str, Any]:
    """Preview, apply against the token and wait for the job."""
    plan = client.post(url, json=body)
    assert plan.status_code == 200, plan.text
    response = client.post(
        url, json={**body, "dryRun": False, "planToken": plan.json()["planToken"]}
    )
    assert response.status_code == 202, response.text
    return _wait(client, response.json()["jobId"])


def _length(path: Path) -> float:
    return float(MediaFile(str(path)).length)  # pyright: ignore[reportUnknownArgumentType, reportUnknownMemberType]


def test_s10_1_1_1_preview(fixture_library: Build) -> None:
    staged = _staged(fixture_library)
    root = _track(fixture_library, "flac")
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        before = (path.read_bytes(), staged.read_bytes())
        track = _preview(
            client, f"/v1/tracks/{track_id}/trim", startSeconds=2, endSeconds=8
        )
        assert track.status_code == 200, track.text
        [item] = track.json()["items"]
        assert item["id"] == track_id
        assert item["before"] == {
            "length": "0:12.00",
            "start": "0:00.00",
            "end": "0:12.00",
        }
        assert item["after"] == {
            "length": "0:06.00",
            "start": "0:02.00",
            "end": "0:08.00",
        }
        inbox = _preview(
            client, "/v1/inbox/trim", path="a.mp3", startSeconds=2, endSeconds=8
        )
        assert inbox.status_code == 200, inbox.text
        [item] = inbox.json()["items"]
        assert (item["id"], item["path"]) == (0, "a.mp3")
        assert item["before"]["start"] == "0:00.00"
        assert item["before"]["length"] == item["before"]["end"]
        assert item["before"]["length"].startswith("0:12.")
        assert item["after"] == {
            "length": "0:06.00",
            "start": "0:02.00",
            "end": "0:08.00",
        }
        assert (path.read_bytes(), staged.read_bytes()) == before


@pytest.mark.parametrize("ext", ["mp3", "m4a", "flac"])
def test_s10_1_1_2_apply(fixture_library: Build, ext: str) -> None:
    root = _track(fixture_library, ext)
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        original = path.read_bytes()
        job = _trim(client, f"/v1/tracks/{track_id}/trim", startSeconds=2, endSeconds=8)
        assert job["state"] == "succeeded", job
        assert job["type"] == "trim"
        assert job["result"]["path"] == str(path)
        assert abs(_length(path) - 6) <= 0.2
        media = MediaFile(str(path))
        assert media.title == "One"
        assert media.genres == ["Rock", "Pop"]
        [entry] = _entries(client, app, job["result"]["batchId"])
        assert entry.state == "done"
        assert entry.path_before == entry.path_after == str(path)
        assert Path(entry.backup_path).read_bytes() == original
        stamp = app.state.library.submit(
            lambda lib: lib.get_item(track_id).get("apollo_trimmed_at")
        ).result()
        assert stamp > 0
        track = client.get(f"/v1/tracks/{track_id}").json()
        assert track["filesize"] == path.stat().st_size


def test_s10_1_1_3_inbox(fixture_library: Build) -> None:
    staged = _staged(fixture_library)
    original = staged.read_bytes()
    app = create_app(runner=AudioRunner(icloud="1\n"))
    with TestClient(app) as client:
        job = _trim(
            client, "/v1/inbox/trim", path="a.mp3", startSeconds=2, endSeconds=8
        )
        assert job["state"] == "succeeded", job
        assert job["result"]["path"] == "a.mp3"
        assert abs(_length(staged) - 6) <= 0.2
        assert MediaFile(str(staged)).title == "Staged"
        [entry] = _entries(client, app, job["result"]["batchId"])
        assert entry.item_id is None
        assert Path(entry.backup_path).read_bytes() == original


def test_s10_1_1_4_limits(fixture_library: Build) -> None:
    root = _track(fixture_library, "flac")
    _staged(fixture_library)
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        track_id, _ = _setup(client, app, root)
        url = f"/v1/tracks/{track_id}/trim"
        cases: list[tuple[dict[str, float], str]] = [
            ({"startSeconds": 12}, "trim-range"),
            ({"startSeconds": 8, "endSeconds": 8}, "trim-range"),
            ({"startSeconds": -1}, "trim-range"),
            ({"endSeconds": 13}, "trim-range"),
            ({"startSeconds": 2, "endSeconds": 6}, "trim-result-too-short"),
        ]
        for body, code in cases:
            for target, extra in ((url, {}), ("/v1/inbox/trim", {"path": "a.mp3"})):
                response = _preview(client, target, **body, **extra)
                assert response.status_code == 422, (body, response.text)
                assert response.json()["type"] == f"/problems/{code}", body
        # A small overshoot means the end of the file, which changes nothing.
        overshoot = _preview(client, url, endSeconds=12.3)
        assert overshoot.status_code == 200
        assert overshoot.json()["items"] == []
        nothing = _preview(
            client,
            url,
            endSeconds=12.3,
            dryRun=False,
            planToken=overshoot.json()["planToken"],
        )
        assert nothing.status_code == 422
        assert nothing.json()["detail"] == "nothing to trim"


def test_s10_1_1_5_refusals(fixture_library: Build) -> None:
    staged = _staged(fixture_library)
    root = _track(fixture_library)
    body = {"startSeconds": 2, "endSeconds": 8}
    app = create_app(runner=AudioRunner(missing=("ffmpeg",)))
    with TestClient(app) as client:
        track_id, _ = _setup(client, app, root)
        for url, extra in (
            (f"/v1/tracks/{track_id}/trim", {}),
            ("/v1/inbox/trim", {"path": "a.mp3"}),
        ):
            response = _preview(client, url, **body, **extra)
            assert response.status_code == 409, response.text
            assert response.json()["type"] == "/problems/capability-unavailable"
    app = create_app(runner=AudioRunner(icloud="1\n"))
    with TestClient(app) as client:
        response = _preview(client, f"/v1/tracks/{track_id}/trim", **body)
        assert response.status_code == 409
        assert response.json()["type"] == "/problems/capability-unavailable"
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        path = Path(client.get(f"/v1/tracks/{track_id}").json()["path"])
        for url, extra, file in (
            (f"/v1/tracks/{track_id}/trim", {}, path),
            ("/v1/inbox/trim", {"path": "a.mp3"}, staged),
        ):
            token = _preview(client, url, **body, **extra).json()["planToken"]
            st = file.stat()
            os.utime(file, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000_000))
            for given in ({"planToken": token}, {}):
                stale = _preview(client, url, **body, **extra, **given, dryRun=False)
                assert stale.status_code == 409, stale.text
                assert stale.json()["type"] == "/problems/plan-stale"
        generic = client.post("/v1/jobs", json={"type": "trim"})
        assert generic.status_code == 422
        assert "queued through its own route" in generic.json()["detail"]
        assert client.get("/v1/jobs").json()["items"] == []


def test_s10_1_1_6_undo(fixture_library: Build) -> None:
    staged = _staged(fixture_library)
    root = _track(fixture_library)
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        for url, extra, file in (
            (f"/v1/tracks/{track_id}/trim", {}, path),
            ("/v1/inbox/trim", {"path": "a.mp3"}, staged),
        ):
            original = file.read_bytes()
            job = _trim(client, url, startSeconds=2, endSeconds=8, **extra)
            assert job["state"] == "succeeded", job
            assert file.read_bytes() != original
            assert _apply(client, job["result"]["batchId"])["state"] == "succeeded"
            assert file.read_bytes() == original
        track = client.get(f"/v1/tracks/{track_id}").json()
        assert track["filesize"] == path.stat().st_size


class _CutFails(AudioRunner):
    """An ffmpeg that fails the cut."""

    def run(self, args: Sequence[str], *, cwd: Path | None = None) -> CommandResult:
        if args[0] == "ffmpeg" and args[1] == "-hide_banner":
            return CommandResult(1, "", "boom\ncut failed")
        return super().run(args, cwd=cwd)


def test_s10_1_1_7_failed(
    fixture_library: Build, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = _track(fixture_library)
    app = create_app(runner=_CutFails())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        original = path.read_bytes()
        url = f"/v1/tracks/{track_id}/trim"
        job = _trim(client, url, startSeconds=2, endSeconds=8)
        assert job["state"] == "failed"
        assert "cut failed" in job["error"]
        assert path.read_bytes() == original

    def broken(*_: Any, **__: Any) -> None:
        raise RuntimeError("index broke")

    monkeypatch.setattr("apollo_api.workflows.replacement.reload_item", broken)
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        job = _trim(client, url, startSeconds=2, endSeconds=8)
        assert job["state"] == "failed"
        assert "index broke" in job["error"]
        assert path.read_bytes() == original

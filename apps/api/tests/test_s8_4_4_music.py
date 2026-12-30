"""S8.4.4: a promotion can also add each file to Music.app, and its undo removes it.

Music.app is never started: every test runs `osascript` against `FakeMusic`.
"""

from collections.abc import Sequence
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from rn_forge.commons.runtime.commands import CommandResult
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.platform.settings import get_settings
from tests.test_s8_1_1_inbox import (
    Build,
    _stage,  # pyright: ignore[reportPrivateUsage]
)
from tests.test_s8_4_1_promote_plan import (
    _complete,  # pyright: ignore[reportPrivateUsage]
    _promote,  # pyright: ignore[reportPrivateUsage]
    _snapshot,  # pyright: ignore[reportPrivateUsage]
)
from tests.test_s14_2_1_undo import (
    _apply,  # pyright: ignore[reportPrivateUsage]
    _entries,  # pyright: ignore[reportPrivateUsage]
    _undo,  # pyright: ignore[reportPrivateUsage]
    _wait,  # pyright: ignore[reportPrivateUsage]
)


class FakeMusic(FakeRunner):
    """An `osascript` that holds tracks by id, and can refuse a file by name."""

    def __init__(self, *, refuse: Sequence[str] = ()) -> None:
        super().__init__({("osascript",): self._osascript}, tools=["osascript"])
        self.tracks: dict[str, str] = {}
        self.refuse = set(refuse)
        self.added = 0

    def _osascript(self, argv: tuple[str, ...]) -> CommandResult:
        script = argv[2]
        if len(argv) == 3:  # the probe
            return CommandResult(0, "available\n")
        argument = argv[3]
        if "delete" in script:
            self.tracks.pop(argument, None)
            return CommandResult(0, "")
        if Path(argument).name in self.refuse:
            return CommandResult(1, "", "execution error: Music refused it\n\n")
        self.added += 1
        persistent_id = f"ID{self.added}"
        self.tracks[persistent_id] = argument
        return CommandResult(0, f"{persistent_id}\n")


def _music_calls(runner: FakeMusic) -> list[tuple[str, ...]]:
    return [c for c in runner.calls if c[0] == "osascript" and len(c) > 3]


def _library(name: str) -> Path:
    return get_settings().library_root / "Rock" / "A" / "X" / name


def _staged(fixture_library: Build, names: Sequence[str]) -> Path:
    inbox = _stage(fixture_library, names)
    for name in names:
        _complete(inbox / name)
    return inbox


def _request(
    client: TestClient, paths: Sequence[str], token: str | None, *, music: bool
) -> Any:
    body = {
        "paths": list(paths),
        "dryRun": False,
        "planToken": token,
        "addToMusic": music,
    }
    return client.post("/v1/inbox/promote", json=body)


def _run(
    client: TestClient, paths: Sequence[str], *, music: bool = True
) -> dict[str, Any]:
    token = _promote(client, list(paths))["planToken"]
    response = _request(client, paths, token, music=music)
    assert response.status_code == 202, response.text
    job = _wait(client, response.json()["jobId"])
    assert job["state"] == "succeeded", job
    return job["result"]


def _tracks(client: TestClient) -> list[dict[str, Any]]:
    return client.get("/v1/tracks").json()["items"]


def _music_ids(client: TestClient, batch: str) -> dict[str, Any]:
    return {
        Path(str(e.path_after)).name: (e.tags_after or {}).get("music_persistent_id")
        for e in _entries(client, client.app, batch)
    }


def test_s8_4_4_1_adds(fixture_library: Build) -> None:
    _staged(fixture_library, ["a.mp3", "b.mp3", "c.mp3"])
    music = FakeMusic()
    with TestClient(create_app(runner=music)) as client:
        result = _run(client, ["a.mp3", "b.mp3"])
        assert (result["promoted"], result["failed"]) == (2, [])
        assert sorted(music.tracks.values()) == [
            str(_library("t0.mp3")),
            str(_library("t1.mp3")),
        ]
        ids = _music_ids(client, result["batchId"])
        assert {name: music.tracks[ids[name]] for name in ids} == {
            name: str(_library(name)) for name in ("t0.mp3", "t1.mp3")
        }
        for call in _music_calls(music):
            assert call[:2] == ("osascript", "-e")
            assert call[3] not in call[2]
        asked = len(_music_calls(music))
        result = _run(client, ["c.mp3"], music=False)
        assert result["promoted"] == 1
        assert len(_music_calls(music)) == asked
        assert _music_ids(client, result["batchId"]) == {"t2.mp3": None}


def test_s8_4_4_1b_token(fixture_library: Build) -> None:
    _staged(fixture_library, ["a.mp3"])
    music = FakeMusic()
    with TestClient(create_app(runner=music)) as client:
        token = _promote(client, ["a.mp3"])["planToken"]
        response = _request(client, ["a.mp3"], token, music=True)
        assert response.status_code == 202, response.text
        _wait(client, response.json()["jobId"])
        assert list(music.tracks.values()) == [str(_library("t0.mp3"))]


def test_s8_4_4_1c_unavailable(fixture_library: Build) -> None:
    inbox = _staged(fixture_library, ["a.mp3"])
    with TestClient(create_app(runner=FakeRunner())) as client:
        token = _promote(client, ["a.mp3"])["planToken"]
        response = _request(client, ["a.mp3"], token, music=True)
        assert response.status_code == 409, response.text
        assert response.json()["type"].endswith("/problems/capability-unavailable")
        assert "osascript is unavailable" in response.text
        assert client.get("/v1/jobs").json()["items"] == []
        assert (inbox / "a.mp3").is_file()
        response = _request(client, ["a.mp3"], token, music=False)
        assert response.status_code == 202, response.text
        _wait(client, response.json()["jobId"])


def test_s8_4_4_2_refused(fixture_library: Build) -> None:
    inbox = _staged(fixture_library, ["a.mp3", "b.mp3"])
    data = (inbox / "b.mp3").read_bytes()
    music = FakeMusic(refuse=["t1.mp3"])
    with TestClient(create_app(runner=music)) as client:
        result = _run(client, ["a.mp3", "b.mp3"])
        assert result["promoted"] == 1
        (failure,) = result["failed"]
        assert failure["path"] == "b.mp3"
        assert "execution error: Music refused it" in failure["reason"]
        entries = _entries(client, client.app, result["batchId"])
        states = {Path(str(e.path_before)).name: e.state for e in entries}
        assert states == {"a.mp3": "done", "b.mp3": "failed"}
        assert (inbox / "b.mp3").read_bytes() == data
        assert not _library("t1.mp3").exists()
        assert [Path(t["path"]).name for t in _tracks(client)] == ["t0.mp3"]
        assert list(music.tracks.values()) == [str(_library("t0.mp3"))]


def test_s8_4_4_2b_rolled_back(
    fixture_library: Build, monkeypatch: pytest.MonkeyPatch
) -> None:
    inbox = _staged(fixture_library, ["a.mp3"])
    unlink = Path.unlink

    def failing_unlink(self: Path, missing_ok: bool = False) -> None:
        if self.name == "a.mp3":
            raise PermissionError("locked")
        unlink(self, missing_ok)

    music = FakeMusic()
    with TestClient(create_app(runner=music)) as client:
        monkeypatch.setattr(Path, "unlink", failing_unlink)
        result = _run(client, ["a.mp3"])
        assert result["promoted"] == 0
        assert music.added == 1
        assert music.tracks == {}
        assert (inbox / "a.mp3").is_file()
        assert not _library("t0.mp3").exists()
        assert _tracks(client) == []


@pytest.mark.parametrize("gone", [False, True])
def test_s8_4_4_3_undo(fixture_library: Build, gone: bool) -> None:
    inbox = _staged(fixture_library, ["sub/a.mp3", "b.mp3"])
    before = _snapshot(inbox)
    music = FakeMusic()
    with TestClient(create_app(runner=music)) as client:
        batch = _run(client, ["sub/a.mp3", "b.mp3"])["batchId"]
        assert len(music.tracks) == 2
        if gone:
            music.tracks.clear()
        job = _apply(client, batch)
        assert job["state"] == "succeeded"
        assert job["result"]["failed"] == []
        assert music.tracks == {}
        assert _snapshot(inbox) == before
        assert _tracks(client) == []


def test_s8_4_4_3b_occupied(fixture_library: Build) -> None:
    inbox = _staged(fixture_library, ["a.mp3"])
    music = FakeMusic()
    with TestClient(create_app(runner=music)) as client:
        batch = _run(client, ["a.mp3"])["batchId"]
        (inbox / "a.mp3").write_bytes(b"newer")
        assert _undo(client, batch).status_code == 200
        job = _apply(client, batch)
        (failure,) = job["result"]["failed"]
        assert "already exists" in failure["reason"]
        assert list(music.tracks.values()) == [str(_library("t0.mp3"))]
        assert (inbox / "a.mp3").read_bytes() == b"newer"
        assert _library("t0.mp3").is_file()

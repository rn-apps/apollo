"""S11.5.2: the `relocate` job applies a plan as one batch, and undo reverses it.

Music.app is never started: every test runs `osascript` against `FakeMusic`.
"""

from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from rn_forge.commons.runtime.commands import CommandResult
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.apple.library_xml import path_key
from apollo_api.apple.models import AppleStat
from apollo_api.platform.models import AuditOp, AuditState
from apollo_api.platform.settings import get_settings
from tests.test_s7_5_1_album_annotations import (
    _apply_undo,  # pyright: ignore[reportPrivateUsage]
    _get,  # pyright: ignore[reportPrivateUsage]
    _save,  # pyright: ignore[reportPrivateUsage]
    _scan,  # pyright: ignore[reportPrivateUsage]
)
from tests.test_s11_5_1_relocate_plan import (
    Fixture,
    _plan,  # pyright: ignore[reportPrivateUsage]
    _retag,  # pyright: ignore[reportPrivateUsage]
    _spec,  # pyright: ignore[reportPrivateUsage]
)
from tests.test_s14_2_1_undo import (
    _entries,  # pyright: ignore[reportPrivateUsage]
    _wait,  # pyright: ignore[reportPrivateUsage]
)


class FakeMusic(FakeRunner):
    """An `osascript` that records the locations it is told to set, or refuses."""

    def __init__(self, *, fail: bool = False) -> None:
        super().__init__({("osascript",): self._osascript}, tools=["osascript"])
        self.fail = fail
        self.locations: list[tuple[str, str]] = []

    def _osascript(self, argv: tuple[str, ...]) -> CommandResult:
        if len(argv) == 3:  # the probe
            return CommandResult(0, "available\n")
        assert "set location" in argv[2]
        if self.fail:
            return CommandResult(1, "", "execution error: Music refused it\n\n")
        self.locations.append((argv[3], argv[4]))
        return CommandResult(0, "")


def _scripts(runner: FakeMusic) -> list[tuple[str, ...]]:
    return [c for c in runner.calls if c[0] == "osascript" and len(c) > 3]


def _gate(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APOLLO_APPLE_RELOCATION_VERIFIED", "true")
    get_settings.cache_clear()


def _misplaced(fixture_library: Fixture, *titles: str) -> tuple[Path, Path, Path]:
    """Build album X and retag it to Y; return the root and both folders."""
    root = fixture_library([_spec(title, "X") for title in titles])
    old = root / "Rock/A/X"
    for title in titles:
        _retag(old / f"{title}.mp3", album="Y")
    return root, old, root.resolve() / "Rock/A/Y"


@contextmanager
def _running(
    root: Path, runner: FakeMusic
) -> Iterator[tuple[TestClient, Any, dict[str, int]]]:
    app = create_app(runner=runner)
    with TestClient(app) as client:
        yield client, app, _scan(client, app, root)


def _add_stats(client: TestClient, app: Any, stats: dict[Path, str]) -> None:
    async def add() -> None:
        async with app.state.sessions() as session:
            for path, persistent_id in stats.items():
                session.add(
                    AppleStat(
                        path=path_key(path),
                        persistent_id=persistent_id,
                        source_path="Library.xml",
                    )
                )
            await session.commit()

    client.portal.call(add)  # type: ignore[union-attr]


def _post_apply(client: TestClient, ids: list[int], token: str) -> Any:
    return client.post("/v1/relocate/apply", json={"ids": ids, "planToken": token})


def _queue(client: TestClient, ids: list[int]) -> str:
    response = _post_apply(client, ids, _plan(client, ids=ids)["planToken"])
    assert response.status_code == 202, response.text
    return str(response.json()["jobId"])


def _result(client: TestClient, job_id: str) -> dict[str, Any]:
    job = _wait(client, job_id)
    assert job["state"] == "succeeded", job
    return job["result"]


def _apply(client: TestClient, ids: list[int]) -> dict[str, Any]:
    return _result(client, _queue(client, ids))


def _paths(client: TestClient) -> dict[str, str]:
    return {i["title"]: i["path"] for i in client.get("/v1/tracks").json()["items"]}


def _relocate_jobs(client: TestClient) -> list[Any]:
    items = client.get("/v1/jobs").json()["items"]
    return [j for j in items if j["type"] == "relocate"]


def _mismatches(client: TestClient) -> int:
    response = client.get("/v1/errors", params={"rule": "path-mismatch"})
    return response.json()["totalSize"]


def test_s11_5_2_1_moves(fixture_library: Fixture) -> None:
    root, old, new = _misplaced(fixture_library, "One", "Two")
    with _running(root, FakeMusic()) as (client, app, ids):
        check = client.post("/v1/jobs", json={"type": "check"}).json()["jobId"]
        _result(client, check)
        assert _mismatches(client) == 2

        result = _apply(client, list(ids.values()))

        assert (result["changed"], result["failed"]) == (2, [])
        assert (result["musicUpdated"], result["musicFailed"]) == (0, 0)
        assert sorted(p.name for p in new.iterdir()) == ["One.mp3", "Two.mp3"]
        assert not old.exists()
        assert _paths(client) == {t: str(new / f"{t}.mp3") for t in ("One", "Two")}
        assert _mismatches(client) == 0
        entries = _entries(client, app, result["batchId"])
        assert [(e.op, e.state) for e in entries] == [
            (AuditOp.FILE_MOVE, AuditState.DONE)
        ] * 2


def test_s11_5_2_2_stale(fixture_library: Fixture) -> None:
    root, old, new = _misplaced(fixture_library, "One")
    with _running(root, FakeMusic()) as (client, _, ids):
        track = ids["One"]
        token = _plan(client, ids=[track])["planToken"]
        new.mkdir(parents=True)
        (new / "One.mp3").touch()

        response = _post_apply(client, [track], token)

        assert response.status_code == 409
        assert response.json()["type"] == "/problems/plan-stale"
        direct = client.post(
            "/v1/jobs", json={"type": "relocate", "payload": {"ids": [track]}}
        )
        assert direct.status_code == 422
        assert "queued through its own route" in direct.json()["detail"]
        assert _relocate_jobs(client) == []
        assert (old / "One.mp3").is_file()


def test_s11_5_2_3_partial(fixture_library: Fixture) -> None:
    root, old, new = _misplaced(fixture_library, "One", "Two")
    with _running(root, FakeMusic()) as (client, _, ids):
        client.post("/v1/jobs/worker/pause")
        job_id = _queue(client, [ids["One"], ids["Two"]])
        new.mkdir(parents=True)
        (new / "Two.mp3").write_bytes(b"taken")
        client.post("/v1/jobs/worker/resume")

        result = _result(client, job_id)

        assert result["changed"] == 1
        assert [f["id"] for f in result["failed"]] == [ids["Two"]]
        assert "already exists" in result["failed"][0]["reason"]
        assert (new / "One.mp3").is_file()
        assert (old / "Two.mp3").is_file()
        assert (new / "Two.mp3").read_bytes() == b"taken"


def test_s11_5_2_4_annotation(fixture_library: Fixture) -> None:
    root, _, _ = _misplaced(fixture_library, "One", "Two")
    with _running(root, FakeMusic()) as (client, _, ids):
        _save(client, "rock/a/x", notes="kept")

        _apply(client, list(ids.values()))

        assert _get(client, "rock/a/y")["notes"] == "kept"
        assert _get(client, "rock/a/x")["exists"] is False


def test_s11_5_2_5_undo(fixture_library: Fixture) -> None:
    root, old, new = _misplaced(fixture_library, "One", "Two")
    with _running(root, FakeMusic()) as (client, _, ids):
        _save(client, "rock/a/x", notes="kept")
        before = _paths(client)
        result = _apply(client, list(ids.values()))

        _apply_undo(client, result["batchId"])

        assert _paths(client) == before
        assert sorted(p.name for p in old.iterdir()) == ["One.mp3", "Two.mp3"]
        assert not new.exists()
        assert _get(client, "rock/a/x")["notes"] == "kept"
        assert _get(client, "rock/a/y")["exists"] is False


@pytest.mark.parametrize("fail", [False, True])
def test_s11_5_2_6_music(
    fixture_library: Fixture, monkeypatch: pytest.MonkeyPatch, fail: bool
) -> None:
    _gate(monkeypatch)
    root, old, new = _misplaced(fixture_library, "One", "Two")
    music = FakeMusic(fail=fail)
    with _running(root, music) as (client, app, ids):
        source = Path(_paths(client)["One"])
        _add_stats(client, app, {source: "PID1"})

        result = _apply(client, list(ids.values()))

        assert (result["changed"], result["failed"]) == (2, [])
        assert (result["musicUpdated"], result["musicFailed"]) == (
            (0, 1) if fail else (1, 0)
        )
        assert (new / "One.mp3").is_file()
        moved = [("PID1", str(new / "One.mp3"))]
        assert music.locations == ([] if fail else moved)

        _apply_undo(client, result["batchId"])

        assert (old / "One.mp3").is_file()
        assert music.locations == ([] if fail else [*moved, ("PID1", str(source))])
        # One call each way, for the one track Music.app knows.
        assert len(_scripts(music)) == 2


def test_s11_5_2_7_gate_off(fixture_library: Fixture) -> None:
    root, _, new = _misplaced(fixture_library, "One")
    music = FakeMusic()
    with _running(root, music) as (client, app, ids):
        _add_stats(client, app, {Path(_paths(client)["One"]): "PID1"})

        result = _apply(client, [ids["One"]])

        assert (result["musicUpdated"], result["musicFailed"]) == (0, 0)
        assert (new / "One.mp3").is_file()
        _apply_undo(client, result["batchId"])
        assert _scripts(music) == []


def test_s11_5_2_7_gate_off_before_undo(
    fixture_library: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    _gate(monkeypatch)
    root, old, _ = _misplaced(fixture_library, "One")
    music = FakeMusic()
    with _running(root, music) as (client, app, ids):
        _add_stats(client, app, {Path(_paths(client)["One"]): "PID1"})
        result = _apply(client, [ids["One"]])
        assert result["musicUpdated"] == 1

    monkeypatch.setenv("APOLLO_APPLE_RELOCATION_VERIFIED", "false")
    get_settings.cache_clear()
    with TestClient(create_app(runner=music)) as client:
        _apply_undo(client, result["batchId"])
        assert (old / "One.mp3").is_file()
        assert len(_scripts(music)) == 1

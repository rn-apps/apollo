"""S13.7.1: a playlist is previewed and sent to Music.app, and nothing there is deleted.

Music.app is never started: every test runs `osascript` against `FakeMusic`.
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from rn_forge.commons.runtime.commands import CommandResult
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.apple.library_xml import path_key
from apollo_api.apple.models import AppleStat
from apollo_api.platform.models import AuditOp, AuditState
from apollo_api.workflows.models import Playlist
from tests.conftest import TrackSpec
from tests.test_s13_1_1_playlists import (
    _TRACKS,  # pyright: ignore[reportPrivateUsage]
    _audit,  # pyright: ignore[reportPrivateUsage]
    _create,  # pyright: ignore[reportPrivateUsage]
    _setup,  # pyright: ignore[reportPrivateUsage]
    _write,  # pyright: ignore[reportPrivateUsage]
)
from tests.test_s13_6_1_import import (
    _list,  # pyright: ignore[reportPrivateUsage]
)
from tests.test_s13_6_1_import import (
    _write as write_export,  # pyright: ignore[reportPrivateUsage]
)

_URL = "/v1/apple/push-playlist"
_NOT_EXPORTED = "not in Music.app's last export"
Build = Callable[[Sequence[TrackSpec]], Path]


@dataclass
class _List:
    name: str
    smart: bool = False
    tracks: list[str] = field(default_factory=list[str])


class FakeMusic(FakeRunner):
    """An `osascript` that holds user playlists by persistent id."""

    def __init__(self) -> None:
        super().__init__({("osascript",): self._osascript}, tools=["osascript"])
        self.lists: dict[str, _List] = {}
        self.refuse: set[str] = set()
        self.fail: str | None = None
        self.made = 0

    def _osascript(self, argv: tuple[str, ...]) -> CommandResult:
        if len(argv) == 3:  # the probe
            return CommandResult(0, "available\n")
        script, persistent_id, name = argv[2:5]
        if "make new user playlist" not in script:
            count = sum(entry.name == name for entry in self.lists.values())
            out = f"{count}\n"
            if linked := self.lists.get(persistent_id):
                out += f"{len(linked.tracks)}|{str(linked.smart).lower()}\n"
            return CommandResult(0, out)
        if self.fail is not None:
            return CommandResult(1, "", f"execution error: {self.fail}\n")
        if not persistent_id:
            self.made += 1
            persistent_id = f"PL{self.made}"
            self.lists[persistent_id] = _List(name)
        entry = self.lists[persistent_id]
        entry.tracks = [p for p in argv[5:] if Path(p).name not in self.refuse]
        return CommandResult(0, f"{persistent_id}\t{len(entry.tracks)}\n")


def _scripts(music: FakeMusic) -> list[tuple[str, ...]]:
    return [c for c in music.calls if c[0] == "osascript" and len(c) > 3]


def _writes(music: FakeMusic) -> list[tuple[str, ...]]:
    return [c for c in _scripts(music) if "make new user playlist" in c[2]]


def _preview(client: TestClient, pid: str) -> dict[str, Any]:
    response = client.post(_URL, json={"playlistId": pid})
    assert response.status_code == 200, response.text
    return response.json()


def _apply(client: TestClient, pid: str, token: str) -> Any:
    body = {"playlistId": pid, "dryRun": False, "planToken": token}
    return client.post(_URL, json=body)


def _push(client: TestClient, pid: str) -> dict[str, Any]:
    response = _apply(client, pid, _preview(client, pid)["planToken"])
    assert response.status_code == 200, response.text
    return response.json()


def _linked(client: TestClient, app: Any, pid: str) -> str | None:
    async def read() -> str | None:
        async with app.state.sessions() as session:
            row = await session.get(Playlist, pid)
            assert row is not None
            return row.apple_persistent_id

    return client.portal.call(read)  # type: ignore[union-attr]


def _link(client: TestClient, app: Any, pid: str, persistent_id: str) -> None:
    async def write() -> None:
        async with app.state.sessions() as session:
            row = await session.get(Playlist, pid)
            assert row is not None
            row.apple_persistent_id = persistent_id
            await session.commit()

    client.portal.call(write)  # type: ignore[union-attr]


def _stats(client: TestClient, app: Any, paths: Sequence[Path]) -> None:
    async def write() -> None:
        async with app.state.sessions() as session:
            session.add_all(
                AppleStat(
                    path=path_key(p), source_path="x.xml", imported_at=datetime.now(UTC)
                )
                for p in paths
            )
            await session.commit()

    client.portal.call(write)  # type: ignore[union-attr]


def _files(root: Path) -> list[str]:
    """The files of One, Two and Three."""
    return [
        str((root / f"Rock/{a}/X/{t}.mp3").resolve())
        for a, t in (("A", "One"), ("B", "Two"), ("C", "Three"))
    ]


def test_s13_7_1_1_preview(fixture_library: Build) -> None:
    root = fixture_library(_TRACKS)
    music = FakeMusic()
    app = create_app(runner=music)
    with TestClient(app, raise_server_exceptions=False) as client:
        ids = _setup(client, app, root)
        pid, _ = _create(client, "Mix", ids)
        entries = len(_audit(client, app))

        plan = _preview(client, pid)
        assert plan["items"] == [
            {
                "id": 0,
                "path": "Playlist: Mix",
                "before": {"Music.app": "not there"},
                "after": {"Music.app": "new playlist with 3 tracks"},
                "relocation": None,
            }
        ]
        assert (plan["affected"], plan["refusals"]) == (1, [])

        music.lists["OTHER"] = _List("Mix", tracks=["x"])
        _stats(client, app, [Path(f) for f in _files(root)[:2]])
        [item] = _preview(client, pid)["items"]
        assert item["after"] == {
            "Music.app": "new playlist with 3 tracks",
            "note": "a playlist of this name exists and is left alone",
            _NOT_EXPORTED: ["Three"],
        }

        _link(client, app, pid, "OTHER")
        [item] = _preview(client, pid)["items"]
        assert item["before"] == {"Music.app": "1 tracks"}
        assert item["after"]["Music.app"] == "refill with 3 tracks"
        assert "note" not in item["after"]

        assert _writes(music) == []
        assert music.lists == {"OTHER": _List("Mix", tracks=["x"])}
        assert len(_audit(client, app)) == entries

        missing = client.post(_URL, json={"playlistId": "gone"})
        assert missing.status_code == 404
        empty, _ = _create(client, "Empty", [])
        refused = client.post(_URL, json={"playlistId": empty})
        assert refused.status_code == 422, refused.text
        assert refused.json()["detail"] == "the playlist has no tracks"


def test_s13_7_1_2_push(fixture_library: Build) -> None:
    root = fixture_library(_TRACKS)
    music = FakeMusic()
    app = create_app(runner=music)
    with TestClient(app, raise_server_exceptions=False) as client:
        one, two, three = _setup(client, app, root)
        pid, _ = _create(client, "Road Mix", [three, one, two])
        files = _files(root)
        order = [files[2], files[0], files[1]]
        stale = _apply(client, pid, "x")
        assert stale.status_code == 409
        assert _writes(music) == []

        done = _push(client, pid)
        [entry] = [e for e in _audit(client, app) if e.op == AuditOp.EXPORT]
        assert done == {
            "playlist": "Road Mix",
            "sent": 3,
            "added": 3,
            "unmatched": 0,
            "batchId": entry.batch_id,
        }
        assert music.lists == {"PL1": _List("Road Mix", tracks=order)}
        [call] = _writes(music)
        assert call[:2] == ("osascript", "-e")
        assert call[3:] == ("", "Road Mix", *order)
        for script_call in _scripts(music):
            for argument in ("Road Mix", *files):
                assert argument not in script_call[2]
        assert _linked(client, app, pid) == "PL1"
        assert entry.state == AuditState.DONE
        assert entry.path_after == "Music.app playlist: Road Mix"
        assert entry.tags_after == {"sent": 3, "landed": 3}


def test_s13_7_1_3_safety(fixture_library: Build) -> None:
    root = fixture_library(_TRACKS)
    music = FakeMusic()
    music.lists["OTHER"] = _List("Mix", tracks=["x"])
    app = create_app(runner=music)
    with TestClient(app, raise_server_exceptions=False) as client:
        one, two, three = _setup(client, app, root)
        pid, _ = _create(client, "Mix", [one, two, three])
        _push(client, pid)
        _write(client, "PATCH", f"/v1/playlists/{pid}", ids=[two])
        _push(client, pid)
        assert sorted(music.lists) == ["OTHER", "PL1"]
        assert music.lists["OTHER"] == _List("Mix", tracks=["x"])
        assert music.lists["PL1"].tracks == [_files(root)[1]]
        assert [c[3] for c in _writes(music)] == ["", "PL1"]

        token = _preview(client, pid)["planToken"]
        music.lists["PL1"].smart = True
        refused = client.post(_URL, json={"playlistId": pid})
        assert refused.status_code == 409, refused.text
        assert refused.json()["detail"] == "“Mix” is a smart playlist in Music.app"
        assert _apply(client, pid, token).status_code == 409
        assert len(_writes(music)) == 2

        # An id apollo holds elsewhere moves to the playlist just pushed.
        other, _ = _create(client, "Other", [one])
        _link(client, app, other, "PL2")
        _push(client, pid := _create(client, "New", [one])[0])
        assert _linked(client, app, pid) == "PL2"
        assert _linked(client, app, other) is None

        for call in _scripts(music):
            assert "delete thePlaylist" not in call[2]
            assert "delete user playlist" not in call[2]


def test_s13_7_1_4_partial(fixture_library: Build) -> None:
    root = fixture_library(_TRACKS)
    music = FakeMusic()
    music.refuse = {"Two.mp3"}
    app = create_app(runner=music)
    with TestClient(app, raise_server_exceptions=False) as client:
        ids = _setup(client, app, root)
        pid, _ = _create(client, "Mix", ids)
        done = _push(client, pid)
        assert (done["sent"], done["added"], done["unmatched"]) == (3, 2, 1)
        [entry] = [e for e in _audit(client, app) if e.op == AuditOp.EXPORT]
        assert entry.tags_after == {"sent": 3, "landed": 2}

        music.fail = "Music got an error"
        other, _ = _create(client, "Other", ids)
        failed = _apply(client, other, _preview(client, other)["planToken"])
        assert failed.status_code == 409, failed.text
        assert failed.json()["type"] == "/problems/music-app-failed"
        assert "Music got an error" in failed.json()["detail"]
        assert _linked(client, app, other) is None
        [failure] = [e for e in _audit(client, app) if e.state == AuditState.FAILED]
        assert failure.op == AuditOp.EXPORT
        assert "Music got an error" in (failure.error or "")


def test_s13_7_1_3_smart_kept(fixture_library: Build, tmp_path: Path) -> None:
    """Importing after a push leaves the pushed smart playlist as it was."""
    root = fixture_library(_TRACKS)
    app = create_app(runner=FakeMusic())
    with TestClient(app) as client:
        _setup(client, app, root)
        body = {"name": "Ones", "kind": "smart", "query": "title:One"}
        _write(client, "POST", "/v1/playlists", **body)
        [found] = client.get("/v1/playlists").json()["items"]
        pid = found["id"]
        _push(client, pid)
        assert _linked(client, app, pid) == "PL1"
        before = client.get(f"/v1/playlists/{pid}").json()

        xml = write_export(
            tmp_path / "library.xml",
            [Path(f) for f in _files(root)],
            [_list("Ones", [2, 3], "PL1")],
        )
        response = client.post("/v1/apple/import-playlists", json={"xmlPath": str(xml)})
        assert response.status_code == 200, response.text
        assert response.json()["items"] == []
        assert client.get(f"/v1/playlists/{pid}").json() == before

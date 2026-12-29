"""S13.5.1: Music.app's statistics are imported from its XML export, read and reconciled.

Music.app is never started: every test runs `osascript` against `FakeApple`.
"""

import os
import plistlib
import unicodedata
from collections.abc import Sequence
from datetime import datetime
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from rn_forge.commons.runtime.commands import CommandResult
from rn_forge.commons.testing import FakeRunner
from rn_forge.web import ValidationFailed

from apollo_api.app import create_app
from apollo_api.apple.library_xml import location_path, path_key, read_stats
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec
from tests.test_s14_2_1_undo import (
    _wait,  # pyright: ignore[reportPrivateUsage]
)

Build = Any


def _write(xml: Path, entries: Sequence[dict[str, Any]]) -> Path:
    xml.parent.mkdir(parents=True, exist_ok=True)
    with xml.open("wb") as handle:
        plistlib.dump(
            {"Tracks": {str(n): entry for n, entry in enumerate(entries)}}, handle
        )
    return xml


def _entry(path: Path, **values: Any) -> dict[str, Any]:
    return {"Location": path.as_uri(), "Persistent ID": path.stem.upper(), **values}


class FakeApple(FakeRunner):
    """An `osascript` that exports the entries it holds, and says Music is running."""

    def __init__(
        self, entries: Sequence[dict[str, Any]] = (), *, denied: bool = False
    ) -> None:
        super().__init__(
            {
                ("osascript",): self._osascript,
                ("defaults",): CommandResult(0, "0\n"),
            },
            tools=["osascript"],
        )
        self.entries = list(entries)
        self.denied = denied

    def _osascript(self, argv: tuple[str, ...]) -> CommandResult:
        script = argv[2]
        if "export source" in script:
            if self.denied:
                return CommandResult(
                    1, "", "execution error: Not authorized to send events. (-1743)\n"
                )
            _write(Path(argv[3]), self.entries)
            return CommandResult(0, "")
        if "is running" in script:
            return CommandResult(0, "true\n")
        return CommandResult(0, "available\n")

    @property
    def exports(self) -> list[tuple[str, ...]]:
        return [c for c in self.calls if len(c) > 3 and "export source" in c[2]]


_SPECS: list[TrackSpec] = [
    {"title": t, "artist": "A", "album": "X", "genre": "Rock"}
    for t in ("one", "two", "three")
]


def _file(name: str) -> Path:
    return get_settings().library_root / "Rock" / "A" / "X" / f"{name}.mp3"


def _job(client: TestClient, body: dict[str, Any]) -> dict[str, Any]:
    response = client.post("/v1/jobs", json=body)
    assert response.status_code == 202, response.text
    return _wait(client, response.json()["jobId"])


def _import(client: TestClient, xml: Path | None = None) -> dict[str, Any]:
    body = {} if xml is None else {"xmlPath": str(xml)}
    response = client.post("/v1/apple/import-stats", json=body)
    assert response.status_code == 202, response.text
    return _wait(client, response.json()["jobId"])


def _stats(client: TestClient, **params: Any) -> list[dict[str, Any]]:
    """Every row of the stats list, one per page."""
    rows: list[dict[str, Any]] = []
    token = None
    while True:
        query = {"pageSize": 1, **params}
        if token:
            query["pageToken"] = token
        response = client.get("/v1/apple/stats", params=query)
        assert response.status_code == 200, response.text
        page = response.json()
        rows.extend(page["items"])
        token = page["nextPageToken"]
        if not token:
            return rows


def test_s13_5_1_1_parse(tmp_path: Path) -> None:
    accented = tmp_path / unicodedata.normalize("NFD", "café song.mp3")
    twice = tmp_path / "twice.mp3"
    bare = tmp_path / "bare.mp3"
    xml = _write(
        tmp_path / "library.xml",
        [
            _entry(
                accented,
                **{
                    "Play Count": 7,
                    "Play Date UTC": datetime(2024, 1, 2, 3, 4, 5),
                    "Rating": 80,
                    "Loved": True,
                    "Skip Count": 2,
                    "Date Added": datetime(2020, 5, 6, 7, 8, 9),
                },
            ),
            _entry(twice, **{"Play Count": 9, "Album Loved": True}),
            _entry(twice, **{"Play Count": 3}),
            _entry(bare),
            {"Name": "cloud only", "Persistent ID": "NONE"},
            {"Location": "https://example.com/stream.mp3", "Persistent ID": "WEB"},
        ],
    )
    stats = {s.path: s for s in read_stats(xml)}
    assert set(stats) == {path_key(p) for p in (accented, twice, bare)}
    first = stats[path_key(accented)]
    assert first.path == unicodedata.normalize("NFC", os.path.realpath(accented))
    assert (first.play_count, first.rating, first.loved, first.skip_count) == (
        7,
        80,
        True,
        2,
    )
    assert first.last_played == "2024-01-02T03:04:05"
    assert first.date_added == "2020-05-06T07:08:09"
    assert (stats[path_key(twice)].play_count, stats[path_key(twice)].loved) == (
        9,
        True,
    )
    empty = stats[path_key(bare)]
    assert (empty.play_count, empty.rating, empty.loved, empty.last_played) == (
        0,
        None,
        False,
        None,
    )
    assert location_path("https://example.com/a.mp3") is None
    (tmp_path / "bad.xml").write_text("not a plist")
    with pytest.raises(ValidationFailed, match="not a Music.app library export"):
        read_stats(tmp_path / "bad.xml")


def test_s13_5_1_2_import(fixture_library: Build, tmp_path: Path) -> None:
    fixture_library(_SPECS)
    music = FakeApple(
        [
            _entry(_file("one"), **{"Play Count": 4}),
            _entry(_file("two"), **{"Play Count": 1}),
            _entry(tmp_path / "elsewhere.mp3"),
        ]
    )
    with TestClient(create_app(runner=music)) as client:
        assert _job(client, {"type": "scan"})["state"] == "succeeded"
        job = _import(client)
        assert job["state"] == "succeeded", job
        export = get_settings().reports_path.resolve() / "apple-library.xml"
        result = job["result"]
        assert (result["total"], result["matched"], result["unmatched"]) == (3, 2, 1)
        assert result["sourcePath"] == str(export)
        assert datetime.fromisoformat(result["importedAt"])
        (call,) = music.exports
        assert call[:2] == ("osascript", "-e")
        assert call[3] == str(export)
        assert str(export) not in call[2]
        given = _write(tmp_path / "given.xml", [_entry(_file("three"))])
        job = _import(client, given)
        assert job["result"]["total"] == 1
        assert len(music.exports) == 1
        assert [r["title"] for r in _stats(client, view="played")] == []
        assert client.get("/v1/apple/status").json()["statsTrackCount"] == 1
        response = client.post(
            "/v1/apple/import-stats", json={"xmlPath": str(tmp_path / "no.xml")}
        )
        assert response.status_code == 404, response.text
        job = _job(
            client,
            {"type": "apple_stats", "payload": {"xmlPath": str(tmp_path / "no.xml")}},
        )
        assert job["state"] == "failed"
        assert job["error"] == f"Music XML export {tmp_path / 'no.xml'} was not found"
        music.denied = True
        job = _import(client)
        assert job["state"] == "failed"
        assert job["error"].startswith("macOS denied Automation access to Music.app")
        bad = tmp_path / "bad.xml"
        bad.write_text("not a plist")
        job = _import(client, bad)
        assert job["state"] == "failed"
        assert job["error"] == f"{bad} is not a Music.app library export"


def test_s13_5_1_2b_configured(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    configured = tmp_path / "configured.xml"
    monkeypatch.setenv("APOLLO_MUSIC_XML_PATH", str(configured))
    get_settings.cache_clear()
    music = FakeApple()
    with TestClient(create_app(runner=music)) as client:
        response = client.post("/v1/apple/import-stats", json={})
        assert response.status_code == 404, response.text
        _write(configured, [_entry(tmp_path / "a.mp3")])
        job = _import(client)
        assert job["result"]["sourcePath"] == str(configured)
        assert music.exports == []


def test_s13_5_1_3_status(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    music = FakeApple([_entry(tmp_path / "a.mp3"), _entry(tmp_path / "b.mp3")])
    with TestClient(create_app(runner=music)) as client:
        assert client.get("/v1/apple/status").json() == {
            "musicRunning": True,
            "icloudSyncLibrary": False,
            "relocationVerified": False,
            "relocationMode": "export-reimport",
            "xmlPath": None,
            "xmlAvailable": False,
            "statsImportedAt": None,
            "statsTrackCount": 0,
            "statsSourcePath": None,
        }
        result = _import(client)["result"]
        status = client.get("/v1/apple/status").json()
        assert status["xmlPath"] == result["sourcePath"]
        assert status["xmlAvailable"] is True
        assert status["statsTrackCount"] == 2
        assert status["statsSourcePath"] == result["sourcePath"]
        assert datetime.fromisoformat(
            status["statsImportedAt"]
        ) == datetime.fromisoformat(result["importedAt"])
    monkeypatch.setenv("APOLLO_APPLE_RELOCATION_VERIFIED", "true")
    get_settings.cache_clear()
    with TestClient(create_app(runner=FakeRunner())) as client:
        status = client.get("/v1/apple/status").json()
        assert status["musicRunning"] is False
        assert status["icloudSyncLibrary"] is None
        assert status["relocationMode"] == "set-location"


def test_s13_5_1_4_stats(tmp_path: Path) -> None:
    def played(day: int) -> datetime:
        return datetime(2024, 1, day)

    music = FakeApple(
        [
            _entry(
                tmp_path / "a.mp3",
                **{"Play Count": 5, "Rating": 20, "Play Date UTC": played(1)},
            ),
            _entry(
                tmp_path / "b.mp3",
                **{"Play Count": 2, "Skip Count": 9, "Loved": True},
            ),
            _entry(
                tmp_path / "c.mp3",
                **{"Play Count": 8, "Rating": 100, "Play Date UTC": played(3)},
            ),
            _entry(tmp_path / "d.mp3", Loved=True, Rating=60),
        ]
    )
    with TestClient(create_app(runner=music)) as client:
        _import(client)

        def titles(**params: Any) -> str:
            return "".join(r["title"] for r in _stats(client, **params))

        assert titles() == "cab"
        assert titles(descending=False) == "bac"
        assert titles(sort="rating") == "cab"
        assert titles(sort="rating", descending=False) == "acb"
        assert titles(sort="skipCount", descending=False) == "acb"
        assert titles(sort="skipCount") == "bca"
        assert titles(sort="lastPlayed") == "cab"
        assert titles(sort="lastPlayed", descending=False) == "acb"
        assert titles(view="loved", sort="rating") == "db"
        assert _stats(client, view="loved", sort="rating")[0] == {
            "path": path_key(tmp_path / "d.mp3"),
            "title": "d",
            "playCount": 0,
            "rating": 60,
            "loved": True,
            "skipCount": 0,
            "lastPlayed": None,
        }
        assert client.get("/v1/apple/stats?sort=path").status_code == 422


def test_s13_5_1_5_reconcile(fixture_library: Build, tmp_path: Path) -> None:
    fixture_library(_SPECS)
    elsewhere = [tmp_path / f"gone{n:03}.mp3" for n in range(201)]
    music = FakeApple([_entry(_file("one")), *map(_entry, reversed(elsewhere))])
    with TestClient(create_app(runner=music)) as client:
        assert _job(client, {"type": "scan"})["state"] == "succeeded"
        response = client.get("/v1/apple/reconcile")
        assert response.status_code == 404, response.text
        assert "No Music XML export is configured" in response.text
        source = _import(client)["result"]["sourcePath"]
        body = client.get("/v1/apple/reconcile").json()
        assert body == {
            "sourcePath": source,
            "matched": 1,
            "missingFromMusicCount": 2,
            "missingFromApolloCount": 201,
            "missingFromMusic": [path_key(_file("three")), path_key(_file("two"))],
            "missingFromApollo": [path_key(p) for p in elsewhere[:200]],
        }

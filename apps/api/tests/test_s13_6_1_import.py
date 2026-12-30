"""S13.6.1: Music.app's playlists are previewed, imported and undone.

Music.app is never started: exports are written here, or by `FakeApple`.
"""

import os
import plistlib
from collections.abc import Sequence
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.apple.library_xml import path_key, read_playlists
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.models import Playlist, PlaylistKind
from tests.conftest import TrackSpec
from tests.test_s13_1_1_playlists import (
    _audit,  # pyright: ignore[reportPrivateUsage]
    _create,  # pyright: ignore[reportPrivateUsage]
)
from tests.test_s13_5_1_apple import (
    FakeApple,
    _file,  # pyright: ignore[reportPrivateUsage]
    _job,  # pyright: ignore[reportPrivateUsage]
)
from tests.test_s14_2_1_undo import (
    _wait,  # pyright: ignore[reportPrivateUsage]
)

Build = Any

_URL = "/v1/apple/import-playlists"
_SPECS: list[TrackSpec] = [
    {"title": t, "artist": "A", "album": "X", "genre": "Rock"}
    for t in ("one", "two", "three")
]


def _list(
    name: str, members: Sequence[int], pid: str | None = None, **values: Any
) -> dict[str, Any]:
    entry: dict[str, Any] = {
        "Name": name,
        "Playlist Items": [{"Track ID": n} for n in members],
        **values,
    }
    if pid is not None:
        entry["Playlist Persistent ID"] = pid
    return entry


def _write(xml: Path, files: Sequence[Path], lists: Sequence[dict[str, Any]]) -> Path:
    """Write an export whose track ids are 1-based places in `files`."""
    tracks = {str(n): {"Location": f.as_uri()} for n, f in enumerate(files, 1)}
    with xml.open("wb") as handle:
        plistlib.dump(
            {"Date": datetime(2026, 12, 1, 9), "Tracks": tracks, "Playlists": lists},
            handle,
        )
    return xml


def _scan(client: TestClient) -> list[int]:
    """Scan and return the ids of one, two and three."""
    assert _job(client, {"type": "scan"})["state"] == "succeeded"
    ids = {t["title"]: t["id"] for t in client.get("/v1/tracks").json()["items"]}
    return [ids["one"], ids["two"], ids["three"]]


def _plan(client: TestClient, xml: Path | None = None) -> dict[str, Any]:
    body = {} if xml is None else {"xmlPath": str(xml)}
    response = client.post(_URL, json=body)
    assert response.status_code == 200, response.text
    return response.json()


def _apply(client: TestClient, token: str, xml: Path | None = None) -> dict[str, Any]:
    body: dict[str, Any] = {"dryRun": False, "planToken": token}
    if xml is not None:
        body["xmlPath"] = str(xml)
    response = client.post(_URL, json=body)
    assert response.status_code == 202, response.text
    return _wait(client, response.json()["jobId"])


def _import(client: TestClient, xml: Path) -> dict[str, Any]:
    job = _apply(client, _plan(client, xml)["planToken"], xml)
    assert job["state"] == "succeeded", job
    return job["result"]


def _playlists(client: TestClient) -> dict[str, dict[str, Any]]:
    """Every playlist's detail, by name."""
    items = client.get("/v1/playlists").json()["items"]
    return {p["name"]: client.get(f"/v1/playlists/{p['id']}").json() for p in items}


def _files() -> list[Path]:
    return [_file("one"), _file("two"), _file("three")]


def test_s13_6_1_1_parse(tmp_path: Path) -> None:
    a, b = tmp_path / "a.mp3", tmp_path / "b.mp3"
    xml = tmp_path / "library.xml"
    with xml.open("wb") as handle:
        plistlib.dump(
            {
                "Tracks": {
                    "1": {"Location": a.as_uri()},
                    "2": {"Location": b.as_uri()},
                    "3": {"Name": "cloud only"},
                    "4": {"Location": "https://example.com/stream.mp3"},
                },
                "Playlists": [
                    _list("Library", [1], Master=True),
                    _list("Music", [1], **{"Distinguished Kind": 4}),
                    _list("Folder", [1], Folder=True),
                    _list("Hidden", [1], Visible=False),
                    _list("  ", [1]),
                    _list("Mix", [2, 3, 1, 4, 9, 2], "AAA"),
                    _list("Recent", [1], **{"Smart Info": b"x"}),
                    {"Name": "Empty"},
                ],
            },
            handle,
        )
    mix, recent, empty = read_playlists(xml)
    assert (mix.name, mix.persistent_id, mix.smart) == ("Mix", "AAA", False)
    assert mix.paths == (path_key(b), path_key(a), path_key(b))
    assert mix.missing == 3
    assert (recent.name, recent.persistent_id, recent.smart) == ("Recent", None, True)
    assert (empty.paths, empty.missing) == ((), 0)


def test_s13_6_1_2_preview(fixture_library: Build, tmp_path: Path) -> None:
    fixture_library(_SPECS)
    lists = [
        _list("Mix", [2, 1, 2], "AAA"),
        _list("New", [3, 4], "BBB"),
    ]
    files = [*_files(), tmp_path / "elsewhere.mp3"]
    music = FakeApple()
    app = create_app(runner=music)
    with TestClient(app) as client:
        one, _two, _three = _scan(client)
        _create(client, "Mix", [one])
        audited = len(_audit(client, app))
        before = _playlists(client)

        xml = _write(tmp_path / "given.xml", files, lists)
        plan = _plan(client, xml)
        assert plan["affected"] == 2
        mix, new = plan["items"]
        assert (mix["path"], new["path"]) == ("Playlist: Mix", "Playlist: New")
        assert mix["before"] == {"tracks": 1, "added": None, "musicApp": None}
        assert mix["after"] == {
            "tracks": 2,
            "added": ["two — A"],
            "musicApp": "linked",
        }
        assert new["after"] == {"name": "New", "tracks": 1, "added": ["three — A"]}
        assert plan["refusals"] == [
            {
                "id": 0,
                "code": "unmatched",
                "message": "Playlist: New: 1 tracks are not in the library",
            }
        ]
        assert _playlists(client) == before
        assert len(_audit(client, app)) == audited

        response = client.post(_URL, json={"xmlPath": str(tmp_path / "no.xml")})
        assert response.status_code == 404, response.text

        export = get_settings().reports_path.resolve() / "apple-library.xml"
        response = client.post(_URL, json={"dryRun": False, "planToken": "x"})
        assert response.status_code == 409, response.text
        _plan(client)
        assert export.is_file()
        assert len(music.exports) == 1


def test_s13_6_1_3_apply(fixture_library: Build, tmp_path: Path) -> None:
    fixture_library(_SPECS)
    lists = [
        _list("Mix", [3, 2], "AAA"),
        _list("Recent", [1], "BBB", **{"Smart Info": b"x"}),
    ]
    app = create_app(runner=FakeApple())
    with TestClient(app) as client:
        one, two, three = _scan(client)
        _create(client, "Mix", [one])
        _create(client, "Only here", [one])
        xml = _write(tmp_path / "given.xml", _files(), lists)

        stale = _plan(client, xml)["planToken"]
        os.utime(xml, ns=(1, 1))
        job = _apply(client, stale, xml)
        assert job["state"] == "failed"
        assert job["error"] == "the export or the playlists changed since the preview"
        assert set(_playlists(client)) == {"Mix", "Only here"}

        result = _import(client, xml)
        assert {k: v for k, v in result.items() if k != "batchId"} == {
            "imported": 2,
            "created": 1,
            "overwritten": 1,
            "unmatched": 0,
        }
        found = _playlists(client)
        assert found["Mix"]["ids"] == [three, two]
        assert found["Recent"]["ids"] == [one]
        assert found["Recent"]["description"] == (
            "Snapshot of the Music.app smart playlist 'Recent' as exported 2026-12-01."
        )
        assert found["Only here"]["ids"] == [one]
        assert found["Only here"]["appleImportedAt"] is None
        assert all(found[n]["appleImportedAt"] for n in ("Mix", "Recent"))
        assert all(found[n]["fromApple"] for n in ("Mix", "Recent"))

        # A later export with the same playlists, under a new date.
        content = plistlib.loads(xml.read_bytes())
        content["Date"] = datetime(2026, 12, 2)
        xml.write_bytes(plistlib.dumps(content))
        audited = len(_audit(client, app))
        assert _plan(client, xml)["items"] == []
        again = _import(client, xml)
        assert (again["created"], again["overwritten"]) == (0, 0)
        assert len(_audit(client, app)) == audited
        assert _playlists(client)["Recent"]["description"].endswith("2026-12-01.")


def test_s13_6_1_4_names(fixture_library: Build, tmp_path: Path) -> None:
    fixture_library(_SPECS)
    lists = [
        _list("Films", [1], "AAA"),
        _list("Films", [2], "BBB"),
        _list("Rock", [3], "CCC"),
    ]
    app = create_app(runner=FakeApple())
    with TestClient(app) as client:
        one, two, three = _scan(client)

        async def add_smart() -> None:
            async with app.state.sessions() as session:
                session.add(
                    Playlist(name="Rock", kind=PlaylistKind.SMART, query="genre:Rock")
                )
                await session.commit()

        client.portal.call(add_smart)  # type: ignore[union-attr]
        xml = _write(tmp_path / "given.xml", _files(), lists)
        _import(client, xml)
        found = _playlists(client)
        assert set(found) == {"Films", "Films (2)", "Rock", "Rock (2)"}
        assert found["Films"]["ids"] == [one]
        assert found["Films (2)"]["ids"] == [two]
        assert found["Rock (2)"]["ids"] == [three]
        assert (found["Rock"]["query"], found["Rock"]["fromApple"]) == (
            "genre:Rock",
            False,
        )
        assert _plan(client, xml)["items"] == []

        # A playlist made again in Music.app does not take over the claimed row.
        _write(xml, _files(), [_list("Films", [3], "DDD")])
        _import(client, xml)
        found = _playlists(client)
        assert found["Films"]["ids"] == [one]
        assert found["Films (3)"]["ids"] == [three]

        async def persistent() -> set[str | None]:
            async with app.state.sessions() as session:
                rows = await session.execute(select(Playlist.apple_persistent_id))
                return set(rows.scalars())

        assert client.portal.call(persistent) == {  # type: ignore[union-attr]
            None,
            "AAA",
            "BBB",
            "CCC",
            "DDD",
        }


def test_s13_6_1_5_undo(fixture_library: Build, tmp_path: Path) -> None:
    fixture_library(_SPECS)
    lists = [_list("Mix", [3, 2], "AAA"), _list("New", [1], "BBB")]
    app = create_app(runner=FakeApple())
    with TestClient(app) as client:
        one, _two, _three = _scan(client)
        _create(client, "Mix", [one])
        xml = _write(tmp_path / "given.xml", _files(), lists)
        batch = _import(client, xml)["batchId"]

        url = f"/v1/audit/batches/{batch}/undo"
        plan = client.post(url, json={}).json()
        assert plan["refusals"] == []
        assert len(plan["items"]) == 2
        response = client.post(
            url, json={"dryRun": False, "planToken": plan["planToken"]}
        )
        assert response.status_code == 202, response.text
        assert _wait(client, response.json()["jobId"])["state"] == "succeeded"
        found = _playlists(client)
        assert set(found) == {"Mix"}
        assert found["Mix"]["ids"] == [one]
        assert found["Mix"]["fromApple"] is False

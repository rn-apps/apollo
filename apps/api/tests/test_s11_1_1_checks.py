"""S11.1.1: the `check` job, the check after a scan and the one-track route."""

import os
import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from mediafile import MediaFile
from rn_forge.commons.runtime.commands import CommandResult
from rn_forge.commons.testing import FakeRunner
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.validation.library import path_fields
from apollo_api.validation.models import TrackCheck
from tests.conftest import TrackSpec

Build = Callable[[Sequence[TrackSpec]], Path]


def _spec(title: str, **extra: Any) -> TrackSpec:
    spec: TrackSpec = {"title": title, "artist": "A", "album": "X", "genre": "Rock"}
    spec.update(extra)  # type: ignore[typeddict-item]
    return spec


def _file(root: Path, title: str, albumartist: str = "A") -> Path:
    return root / "Rock" / albumartist / "X" / f"{title}.mp3"


def _complete(path: Path, **tags: Any) -> None:
    media = MediaFile(str(path))
    media.composers = ["C"]
    media.language = "eng"
    for key, value in tags.items():
        setattr(media, key, value)
    media.save()


def _index(app: Any, root: Path) -> None:
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()


def _ids(client: TestClient) -> dict[str, int]:
    return {i["title"]: i["id"] for i in client.get("/v1/tracks").json()["items"]}


def _rows(client: TestClient, app: Any) -> dict[int, TrackCheck]:
    async def read() -> dict[int, TrackCheck]:
        async with app.state.sessions() as session:
            rows = (await session.execute(select(TrackCheck))).scalars()
            return {row.item_id: row for row in rows}

    return client.portal.call(read)  # type: ignore[union-attr]


def _run(client: TestClient, job_type: str, **payload: Any) -> Any:
    response = client.post("/v1/jobs", json={"type": job_type, "payload": payload})
    assert response.status_code == 202, response.text
    job_id = response.json()["jobId"]
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        body = client.get(f"/v1/jobs/{job_id}").json()
        if body["state"] in {"succeeded", "failed"}:
            assert body["state"] == "succeeded", body["error"]
            return body["result"]
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish")


def test_s11_1_1_1_findings(fixture_library: Build) -> None:
    root = fixture_library([_spec("Good"), _spec("Bare"), _spec("Astray")])
    _complete(_file(root, "Good"))
    media = MediaFile(str(_file(root, "Bare")))
    media.composers = ["C"]
    media.save()
    _complete(_file(root, "Astray"), albumartist="Other")
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        ids = _ids(client)
        assert _run(client, "check") == {"checked": 3}
        rows = _rows(client, app)
        assert rows[ids["Good"]].failed_checks == []
        bare = rows[ids["Bare"]]
        assert bare.failed_checks == ["tag_check"]
        assert bare.check["missing"] == ["language"]
        astray = rows[ids["Astray"]]
        assert astray.failed_checks == ["tag_check"]
        assert astray.check["inconsistent"] == {"albumartist": ["Other", "A"]}
        assert client.get("/v1/status").json()["errors"] == 2


def test_s11_1_1_2_sanitised(fixture_library: Build) -> None:
    root = fixture_library([_spec("One", albumartist="AC_DC")])
    _complete(_file(root, "One", "AC_DC"), albumartist="AC/DC")
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        _run(client, "check")
        row = _rows(client, app)[_ids(client)["One"]]
        assert row.check["inconsistent"] == {}
        assert row.failed_checks == []


def test_s11_1_1_2_disc_folder(fixture_library: Build) -> None:
    root = fixture_library([_spec("One"), _spec("Two")])
    for title, disc in (("One", 1), ("Two", 10)):
        source = _file(root, title)
        _complete(source, disc=disc)
        folder = source.parent / f"Disc {disc}"
        folder.mkdir()
        source.rename(folder / source.name)
    with TestClient(create_app()) as client:
        _index(client.app, root)
        for track_id in _ids(client).values():
            assert client.get(f"/v1/tracks/{track_id}/check").json()["ok"] is True


def test_s11_1_1_2_unicode_form() -> None:
    composed = path_fields(Path("/m/Rock/Beyonc\u00e9/X/One.mp3"), Path("/m"))
    decomposed = path_fields(Path("/m/Rock/Beyonce\u0301/X/One.mp3"), Path("/m"))
    assert composed == decomposed
    assert composed["albumartist"] == "Beyonc\u00e9"


def test_s11_1_1_3_broken(fixture_library: Build) -> None:
    root = fixture_library([_spec("Gone"), _spec("Junk"), _spec("Silent")])
    for title in ("Gone", "Junk", "Silent"):
        _complete(_file(root, title))
    runner = FakeRunner(
        {("ffprobe",): CommandResult(1, "", "bad\n")}, tools=["ffprobe"]
    )
    app = create_app(runner=runner)
    with TestClient(app) as client:
        _index(app, root)
        ids = _ids(client)
        _file(root, "Gone").unlink()
        _file(root, "Junk").write_bytes(b"not audio")
        _run(client, "check")
        rows = _rows(client, app)
        gone = rows[ids["Gone"]]
        assert gone.failed_checks == ["file_missing"]
        assert gone.quality_error == "Indexed file is missing"
        assert gone.mtime is None
        assert "tag_check" in rows[ids["Junk"]].failed_checks
        silent = rows[ids["Silent"]]
        assert silent.failed_checks == ["audio_probe"]
        assert silent.quality_error == "bad"


def test_s11_1_1_4_stale(fixture_library: Build) -> None:
    root = fixture_library([_spec("One"), _spec("Two")])
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        ids = _ids(client)
        assert _run(client, "check", staleOnly=True) == {"checked": 2}
        assert _run(client, "check", staleOnly=True) == {"checked": 0}
        os.utime(_file(root, "One"), (1, 1))
        assert _run(client, "check", staleOnly=True) == {"checked": 1}
        app.state.library.submit(lambda lib: lib.get_item(ids["Two"]).remove()).result()
        assert _run(client, "check") == {"checked": 1}
        assert list(_rows(client, app)) == [ids["One"]]


def test_s11_1_1_5_one_track(fixture_library: Build) -> None:
    root = fixture_library([_spec("One")])
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        track_id = _ids(client)["One"]
        response = client.get(f"/v1/tracks/{track_id}/check")
        assert response.status_code == 200
        body = response.json()
        assert body["ok"] is False
        assert body["failedChecks"] == ["tag_check"]
        assert body["missing"] == ["composers", "language"]
        assert body["expectedPath"] == str(_file(root.resolve(), "One"))
        _complete(_file(root, "One"))
        assert client.get(f"/v1/tracks/{track_id}/check").json()["ok"] is True
        assert _rows(client, app) == {}
        assert client.get("/v1/tracks/999/check").status_code == 404


def test_s11_1_1_6_scan(fixture_library: Build) -> None:
    fixture_library([_spec("One"), _spec("Two")])
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        assert _run(client, "scan") == {"added": 2}
        assert sorted(_rows(client, app)) == sorted(_ids(client).values())

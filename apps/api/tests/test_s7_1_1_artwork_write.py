"""S7.1.1: the track artwork write API."""

import time
from collections.abc import Callable, Sequence
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.error import URLError

import pytest
from fastapi.testclient import TestClient
from mediafile import Image, MediaFile
from rn_forge.commons.runtime.commands import CommandResult
from rn_forge.commons.testing import FakeRunner
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.media.tools import PROBES
from apollo_api.platform.models import AuditEntry
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

ICLOUD = ("defaults", "read", "com.apple.Music", "iCloudLibraryEnabled")
_ONE: list[TrackSpec] = [{"title": "One", "artist": "A", "album": "X", "genre": "Rock"}]
JPEG = b"\xff\xd8\xff" + b"jpeg" * 500
JPEG2 = b"\xff\xd8\xff" + b"other" * 500
PNG = b"\x89PNG\r\n\x1a\n" + b"png" * 500

type Build = Callable[[Sequence[TrackSpec]], Path]


def _runner(*, icloud: str) -> FakeRunner:
    results = {
        argv: CommandResult(0, f"{name} version 1.0") for name, argv in PROBES.items()
    }
    results[ICLOUD] = CommandResult(0, icloud)
    return FakeRunner(results, tools=list(PROBES))


def _setup(client: TestClient, app: Any, root: Path) -> tuple[int, Path]:
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
    item = client.get("/v1/tracks").json()["items"][0]
    return item["id"], Path(item["path"])


def _entries(client: TestClient, app: Any, batch_id: str | None = None) -> list[Any]:
    async def read() -> list[Any]:
        async with app.state.sessions() as session:
            query = select(AuditEntry)
            if batch_id is not None:
                query = query.where(AuditEntry.batch_id == batch_id)
            return list((await session.execute(query)).scalars())

    return client.portal.call(read)  # type: ignore[union-attr]


def _embed(path: Path, data: bytes) -> None:
    media = MediaFile(str(path), id3v23=False)
    media.images = [Image(data)]
    media.save()


def _pictures(path: Path) -> list[bytes]:
    images: Any = MediaFile(str(path)).images
    return [bytes(image.data) for image in images or []]


def _tags(path: Path) -> tuple[Any, ...]:
    media = MediaFile(str(path))
    return (media.title, media.artist, media.album, media.genres, media.track)


def _put(
    client: TestClient,
    track_id: int,
    data: bytes | None = None,
    **form: Any,
) -> Any:
    files = None if data is None else {"file": ("cover", data)}
    return client.put(f"/v1/tracks/{track_id}/artwork", files=files, data=form)


def _apply_put(
    client: TestClient, track_id: int, data: bytes | None = None, **form: Any
) -> Any:
    plan = _put(client, track_id, data, **form)
    assert plan.status_code == 200, plan.text
    response = _put(
        client,
        track_id,
        data,
        dryRun="false",
        planToken=plan.json()["planToken"],
        **form,
    )
    assert response.status_code == 200, response.text
    return response.json()


def _delete(client: TestClient, track_id: int, **params: Any) -> Any:
    return client.delete(f"/v1/tracks/{track_id}/artwork", params=params)


def _undo_apply(client: TestClient, batch_id: str) -> str:
    """Run the undo job and return the undo batch's id."""
    url = f"/v1/audit/batches/{batch_id}/undo"
    preview = client.post(url, json={})
    assert preview.status_code == 200, preview.text
    response = client.post(
        url, json={"dryRun": False, "planToken": preview.json()["planToken"]}
    )
    assert response.status_code == 202, response.text
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        job: dict[str, Any] = client.get(f"/v1/jobs/{response.json()['jobId']}").json()
        if job["state"] in {"succeeded", "failed"}:
            assert job["state"] == "succeeded", job
            assert job["result"]["failed"] == []
            return str(job["result"]["batchId"])
        time.sleep(0.05)
    raise AssertionError("undo job did not finish")


def test_s7_1_1_1_replace(fixture_library: Build) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        _embed(path, JPEG)
        before = path.read_bytes()
        tags = _tags(path)
        plan = _put(client, track_id, PNG)
        assert plan.status_code == 200, plan.text
        (item,) = plan.json()["items"]
        assert item["before"]["artwork"].startswith("JPEG · 2 KB · ")
        assert item["after"]["artwork"].startswith("PNG · 1 KB · ")
        assert plan.json()["affected"] == 1
        assert path.read_bytes() == before

        done = _apply_put(client, track_id, PNG)
        assert done["track"]["id"] == track_id
        assert _pictures(path) == [PNG]
        assert _tags(path) == tags
        (entry,) = _entries(client, app, done["batchId"])
        assert (entry.op, entry.state, entry.item_id) == ("tag_write", "done", track_id)
        assert Path(entry.backup_path).read_bytes() == JPEG
        assert Path(entry.backup_path).is_relative_to(
            get_settings().trash_path / done["batchId"] / "artwork"
        )
        assert _put(client, track_id, PNG).json()["items"] == []


def test_s7_1_1_2_remove(fixture_library: Build) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        nothing = _delete(client, track_id)
        assert nothing.status_code == 200, nothing.text
        assert nothing.json()["items"] == []

        _embed(path, JPEG)
        before = path.read_bytes()
        plan = _delete(client, track_id).json()
        (item,) = plan["items"]
        assert item["before"]["artwork"].startswith("JPEG · ")
        assert item["after"] == {"artwork": None}
        assert path.read_bytes() == before

        response = _delete(
            client, track_id, dryRun="false", planToken=plan["planToken"]
        )
        assert response.status_code == 200, response.text
        assert _pictures(path) == []


def test_s7_1_1_3_invalid(fixture_library: Build) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        before = path.read_bytes()
        too_big = b"\xff\xd8\xff" + b"0" * (10 * 1024 * 1024)
        for data in (b"GIF89a-not-allowed", too_big):
            response = _put(client, track_id, data)
            assert response.status_code == 422, response.text
            assert response.json()["type"] == "/problems/artwork-invalid-image"
        assert _put(client, track_id).status_code == 422
        both = _put(client, track_id, JPEG, url="http://example.test/a.jpg")
        assert both.status_code == 422
        assert path.read_bytes() == before


def test_s7_1_1_4_url(fixture_library: Build, monkeypatch: pytest.MonkeyPatch) -> None:
    root = fixture_library(_ONE)
    fetched: list[str] = []

    def fake(url: str, timeout: float) -> BytesIO:
        fetched.append(url)
        if url.endswith("gone.jpg"):
            raise URLError("gone")
        return BytesIO(JPEG)

    monkeypatch.setattr("apollo_api.media.artwork.urlopen", fake)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        url = "https://example.test/a.jpg"
        plan = _put(client, track_id, url=url)
        assert plan.status_code == 200, plan.text
        assert plan.json()["items"][0]["after"]["artwork_url"] == url
        done = _apply_put(client, track_id, url=url)
        assert _pictures(path) == [JPEG]
        (entry,) = _entries(client, app, done["batchId"])
        assert entry.tags_after["artwork_url"] == url

        count = len(fetched)
        for bad in ("file:///etc/hosts", "http://example.test/gone.jpg"):
            response = _put(client, track_id, url=bad)
            assert response.status_code == 502, response.text
            assert response.json()["type"] == "/problems/artwork-fetch"
        assert len(fetched) == count + 1

    def boom(url: str, timeout: float) -> BytesIO:
        raise AssertionError("fetched")

    monkeypatch.setattr("apollo_api.media.artwork.urlopen", boom)
    app = create_app(runner=_runner(icloud="1\n"))
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        before = path.read_bytes()
        response = _put(client, track_id, url="https://example.test/a.jpg")
        assert response.status_code == 409, response.text
        assert response.json()["type"] == "/problems/capability-unavailable"
        assert path.read_bytes() == before


def test_s7_1_1_5_stale(fixture_library: Build) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        token = _put(client, track_id, JPEG).json()["planToken"]
        other = _put(client, track_id, JPEG2, dryRun="false", planToken=token)
        assert other.status_code == 409, other.text
        assert other.json()["type"] == "/problems/plan-stale"

        _embed(path, PNG)
        before = path.read_bytes()
        changed = _put(client, track_id, JPEG, dryRun="false", planToken=token)
        assert changed.status_code == 409, changed.text
        assert changed.json()["type"] == "/problems/plan-stale"
        assert path.read_bytes() == before
        assert _entries(client, app) == []


def test_s7_1_1_6_undo(fixture_library: Build) -> None:
    root = fixture_library(_ONE)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)

        # From no picture, keeping a title edit made after.
        done = _apply_put(client, track_id, JPEG)
        edit = {"changes": {"title": "Later"}}
        plan = client.patch(f"/v1/tracks/{track_id}", json=edit).json()
        applied = client.patch(
            f"/v1/tracks/{track_id}",
            json={**edit, "dryRun": False, "planToken": plan["planToken"]},
        )
        assert applied.status_code == 200, applied.text
        # The title edit refiles the track; the undo must follow it.
        renamed = Path(applied.json()["track"]["path"])
        assert renamed != path
        path = renamed
        undo_id = _undo_apply(client, done["batchId"])
        assert _pictures(path) == []
        assert MediaFile(str(path)).title == "Later"
        # And the undo is itself undone.
        _undo_apply(client, undo_id)
        assert _pictures(path) == [JPEG]

        # To the previous bytes.
        second = _apply_put(client, track_id, PNG)
        _undo_apply(client, second["batchId"])
        assert _pictures(path) == [JPEG]

        # A picture changed again is refused.
        third = _apply_put(client, track_id, PNG)
        _embed(path, JPEG2)
        preview = client.post(
            f"/v1/audit/batches/{third['batchId']}/undo", json={}
        ).json()
        assert preview["items"] == []
        assert preview["refusals"][0]["code"] == "changed-since"
        assert _pictures(path) == [JPEG2]

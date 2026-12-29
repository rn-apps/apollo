"""S7.2.1: the album artwork API and its job."""

import time
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from mediafile import Image, MediaFile
from rn_forge.commons.testing import FakeRunner
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.platform.models import AuditEntry
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

type Build = Callable[[Sequence[TrackSpec]], Path]

_SPECS: list[TrackSpec] = [
    {"title": title, "artist": "A", "album": "X", "genre": "Rock"}
    for title in ("t0", "t1", "t2")
]
JPEG = b"\xff\xd8\xff" + b"jpeg" * 500
JPEG2 = b"\xff\xd8\xff" + b"other" * 500
PNG = b"\x89PNG\r\n\x1a\n" + b"png" * 500


@contextmanager
def _scanned(
    root: Path,
) -> Iterator[tuple[TestClient, Any, str, list[int], list[Path]]]:
    """Scan `root`; yield the album id and its track ids and paths, by title."""
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        items = client.get("/v1/tracks").json()["items"]
        items.sort(key=lambda i: i["title"])
        (album,) = client.get("/v1/albums").json()["items"]
        yield (
            client,
            app,
            album["id"],
            [i["id"] for i in items],
            [Path(i["path"]) for i in items],
        )


def _embed(path: Path, data: bytes) -> None:
    media = MediaFile(str(path), id3v23=False)
    media.images = [Image(data)]
    media.save()


def _pictures(path: Path) -> list[bytes]:
    images: Any = MediaFile(str(path)).images
    return [bytes(image.data) for image in images or []]


def _put(client: TestClient, album_id: str, data: bytes, **form: Any) -> Any:
    return client.put(
        f"/v1/albums/{album_id}/artwork", files={"file": ("cover", data)}, data=form
    )


def _wait(client: TestClient, job_id: str) -> dict[str, Any]:
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        body: dict[str, Any] = client.get(f"/v1/jobs/{job_id}").json()
        if body["state"] in {"succeeded", "failed", "cancelled"}:
            assert body["state"] == "succeeded", body
            return body
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish")


def _run(client: TestClient, album_id: str, data: bytes) -> dict[str, Any]:
    """Dry-run, apply against the token and wait for the job."""
    plan = _put(client, album_id, data)
    assert plan.status_code == 200, plan.text
    response = _put(
        client, album_id, data, dryRun="false", planToken=plan.json()["planToken"]
    )
    assert response.status_code == 202, response.text
    return _wait(client, response.json()["jobId"])


def _jobs(client: TestClient, job_type: str) -> list[Any]:
    items = client.get("/v1/jobs").json()["items"]
    return [j for j in items if j["type"] == job_type]


def _entries(client: TestClient, app: Any) -> list[Any]:
    async def read() -> list[Any]:
        async with app.state.sessions() as session:
            return list((await session.execute(select(AuditEntry))).scalars())

    return client.portal.call(read)  # type: ignore[union-attr]


def _staged() -> list[Path]:
    uploads = get_settings().cache_path / "uploads"
    return list(uploads.iterdir()) if uploads.exists() else []


def test_s7_2_1_1_plan(fixture_library: Build) -> None:
    with _scanned(fixture_library(_SPECS)) as (client, app, album, ids, paths):
        _embed(paths[1], JPEG)
        paths[2].unlink()
        before = [p.read_bytes() for p in paths[:2]]

        response = _put(client, album, JPEG)

        assert response.status_code == 200, response.text
        plan = response.json()
        (item,) = plan["items"]
        assert item["id"] == ids[0]
        assert item["before"] == {"artwork": None}
        assert item["after"]["artwork"].startswith("JPEG · ")
        assert (plan["affected"], plan["truncated"]) == (1, False)
        (refusal,) = plan["refusals"]
        assert (refusal["id"], refusal["code"]) == (ids[2], "file-missing")
        assert [p.read_bytes() for p in paths[:2]] == before
        assert _entries(client, app) == []
        assert _jobs(client, "artwork") == []
        assert _staged() == []


def test_s7_2_1_2_job(fixture_library: Build) -> None:
    with _scanned(fixture_library(_SPECS)) as (client, app, album, ids, paths):
        _embed(paths[1], JPEG)

        job = _run(client, album, JPEG)

        assert job["type"] == "artwork"
        assert job["result"]["changed"] == 2
        assert job["result"]["failed"] == []
        for path in paths:
            assert _pictures(path) == [JPEG]
        entries = _entries(client, app)
        assert sorted(e.item_id for e in entries) == sorted([ids[0], ids[2]])
        assert {(e.batch_id, e.job_id) for e in entries} == {
            (job["result"]["batchId"], job["id"])
        }
        assert (get_settings().cache_path / "uploads").is_dir()
        assert _staged() == []


def test_s7_2_1_3_undo(fixture_library: Build) -> None:
    with _scanned(fixture_library(_SPECS)) as (client, _, album, _, paths):
        _embed(paths[0], JPEG2)
        _embed(paths[1], PNG)
        batch_id = _run(client, album, JPEG)["result"]["batchId"]

        url = f"/v1/audit/batches/{batch_id}/undo"
        token = client.post(url, json={}).json()["planToken"]
        response = client.post(url, json={"dryRun": False, "planToken": token})
        assert response.status_code == 202, response.text
        assert _wait(client, response.json()["jobId"])["result"]["failed"] == []

        assert [_pictures(p) for p in paths] == [[JPEG2], [PNG], []]


def test_s7_2_1_4_refused(fixture_library: Build) -> None:
    with _scanned(fixture_library(_SPECS)) as (client, _, album, _, paths):
        unknown = _put(client, "nope", JPEG)
        assert unknown.status_code == 404, unknown.text

        invalid = _put(client, album, b"GIF89a-not-allowed")
        assert invalid.status_code == 422, invalid.text
        assert invalid.json()["type"] == "/problems/artwork-invalid-image"

        token = _put(client, album, JPEG).json()["planToken"]
        _embed(paths[0], PNG)
        for data in (JPEG, JPEG2):
            stale = _put(client, album, data, dryRun="false", planToken=token)
            assert stale.status_code == 409, stale.text
            assert stale.json()["type"] == "/problems/plan-stale"

        assert _jobs(client, "artwork") == []
        assert _staged() == []

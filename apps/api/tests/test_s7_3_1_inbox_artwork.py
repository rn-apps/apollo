"""S7.3.1: replace and remove a staged file's cover art, previewed and reversible."""

import shutil
import time
from collections.abc import Callable, Sequence
from io import BytesIO
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from mediafile import Image, MediaFile
from rn_forge.commons.runtime.commands import CommandResult
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.media.tools import PROBES
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

Build = Callable[[Sequence[TrackSpec]], Path]

ICLOUD = ("defaults", "read", "com.apple.Music", "iCloudLibraryEnabled")
JPEG = b"\xff\xd8\xff" + b"jpeg" * 500
PNG = b"\x89PNG\r\n\x1a\n" + b"png" * 500
NAME = "a/one.mp3"


def _spec(title: str) -> TrackSpec:
    return {"title": title, "artist": "A", "album": "X", "genre": "Rock"}


def _stage(fixture_library: Build, names: Sequence[str]) -> Path:
    """Build one file per name and move each to that path under the inbox."""
    root = fixture_library([_spec(f"t{i}") for i in range(len(names))])
    inbox = get_settings().inbox_path
    for i, name in enumerate(names):
        (inbox / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.move(root / "Rock" / "A" / "X" / f"t{i}.mp3", inbox / name)
    return inbox


def _client(runner: FakeRunner | None = None) -> TestClient:
    return TestClient(create_app(runner=runner or FakeRunner()))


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


def _put(
    client: TestClient, data: bytes | None = None, path: str = NAME, **form: Any
) -> Any:
    files = None if data is None else {"file": ("cover", data)}
    return client.put(
        "/v1/inbox/artwork", params={"path": path}, files=files, data=form
    )


def _delete(client: TestClient, path: str = NAME, **params: Any) -> Any:
    return client.delete("/v1/inbox/artwork", params={"path": path, **params})


def _apply_put(client: TestClient, data: bytes | None = None, **form: Any) -> Any:
    plan = _put(client, data, **form)
    assert plan.status_code == 200, plan.text
    token = plan.json()["planToken"]
    response = _put(client, data, dryRun="false", planToken=token, **form)
    assert response.status_code == 200, response.text
    return response.json()


def _apply_delete(client: TestClient) -> Any:
    plan = _delete(client)
    assert plan.status_code == 200, plan.text
    token = plan.json()["planToken"]
    response = _delete(client, dryRun="false", planToken=token)
    assert response.status_code == 200, response.text
    return response.json()


def _pictures(path: Path) -> list[bytes]:
    images: Any = MediaFile(str(path)).images
    return [bytes(image.data) for image in images or []]


def _tags(path: Path) -> tuple[Any, ...]:
    media = MediaFile(str(path))
    return (media.title, media.artist, media.album, media.genres)


def test_s7_3_1_1_replace(fixture_library: Build) -> None:
    path = _stage(fixture_library, [NAME]) / NAME
    with _client() as client:
        before, tags = path.read_bytes(), _tags(path)
        plan = _put(client, JPEG)
        assert plan.status_code == 200, plan.text
        (item,) = plan.json()["items"]
        assert item["target"] == f"inbox:{NAME}"
        assert item["before"] == {"artwork": None}
        assert item["after"]["artwork"].startswith("JPEG")
        assert plan.json()["affected"] == 1
        assert path.read_bytes() == before

        done = _apply_put(client, JPEG)
        assert done["file"]["hasArtwork"] is True
        assert _pictures(path) == [JPEG]
        assert _tags(path) == tags
        (listed,) = client.get("/v1/inbox").json()["items"]
        assert listed["hasArtwork"] is True


def test_s7_3_1_2_remove_and_undo(fixture_library: Build) -> None:
    path = _stage(fixture_library, [NAME]) / NAME
    media = MediaFile(str(path), id3v23=False)
    media.images = [Image(PNG)]
    media.save()
    with _client() as client:
        replaced = _apply_put(client, JPEG)
        removed = _apply_delete(client)
        assert removed["file"]["hasArtwork"] is False
        assert _pictures(path) == []

        _undo_apply(client, removed["batchId"])
        assert _pictures(path) == [JPEG]
        _undo_apply(client, replaced["batchId"])
        assert _pictures(path) == [PNG]


def test_s7_3_1_3_refused(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, [NAME])
    path = inbox / NAME
    outside = inbox.parent / "outside.mp3"
    shutil.copy(path, outside)
    with _client() as client:
        before = path.read_bytes()
        for response in (
            _put(client, JPEG, path="../outside.mp3"),
            _delete(client, path="../outside.mp3"),
        ):
            assert response.status_code == 404, response.text
        assert outside.read_bytes() == before

        response = _put(client, b"GIF89a-not-allowed")
        assert response.status_code == 422, response.text
        assert response.json()["type"] == "/problems/artwork-invalid-image"

        token = _put(client, JPEG).json()["planToken"]
        response = _put(client, PNG, dryRun="false", planToken=token)
        assert response.status_code == 409, response.text
        assert path.read_bytes() == before


def test_s7_3_1_4_icloud(
    fixture_library: Build, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = _stage(fixture_library, [NAME]) / NAME

    def fake(url: str, timeout: float) -> BytesIO:
        return BytesIO(PNG)

    monkeypatch.setattr("apollo_api.media.artwork.urlopen", fake)
    results = {
        argv: CommandResult(0, f"{name} version 1.0") for name, argv in PROBES.items()
    }
    results[ICLOUD] = CommandResult(0, "1\n")
    with _client(FakeRunner(results, tools=list(PROBES))) as client:
        assert client.get("/v1/status").json()["checks"]["icloudSyncLibrary"] is True
        _apply_put(client, JPEG)
        assert _pictures(path) == [JPEG]
        url = "https://example.test/a.png"
        plan = _put(client, url=url)
        assert plan.json()["items"][0]["after"]["artwork_url"] == url
        _apply_put(client, url=url)
        assert _pictures(path) == [PNG]

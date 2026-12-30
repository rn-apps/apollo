"""S9.1.1: the download job."""

import json
import shutil
import time
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from mediafile import MediaFile
from rn_forge.commons.runtime.commands import CommandResult
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.media.fields import register_fields
from apollo_api.media.tools import PROBES
from apollo_api.platform.settings import get_settings
from tests.fake_ytdlp import FakeYtDlp
from tests.test_s14_2_1_undo import _wait

URL = "https://example.com/watch/song"
_TOOLS = ["yt-dlp", "ffmpeg", "ffprobe"]


def _client(fake: FakeYtDlp, tools: list[str] = _TOOLS) -> TestClient:
    results = {
        argv: CommandResult(0, f"{name} version 1.0") for name, argv in PROBES.items()
    }
    runner = FakeRunner(results, tools=tools)
    return TestClient(create_app(runner=runner, spawn=fake))


def _submit(client: TestClient, payload: dict[str, Any]) -> Any:
    return client.post("/v1/jobs", json={"type": "download", "payload": payload})


def _download(client: TestClient, url: str = URL) -> dict[str, Any]:
    response = _submit(client, {"url": url})
    assert response.status_code == 202, response.text
    return _wait(client, response.json()["jobId"])


def _jobs(client: TestClient) -> list[Any]:
    return client.get("/v1/jobs").json()["items"]


def _files() -> list[Path]:
    return [p for p in get_settings().inbox_path.rglob("*") if p.is_file()]


def test_s9_1_1_1_downloads(audio_fixtures: Path) -> None:
    fake = FakeYtDlp(audio_fixtures)
    with _client(fake) as client:
        job = _download(client)
    assert job["state"] == "succeeded", job
    [_, argv] = fake.calls
    assert argv[0] == "yt-dlp"
    assert argv[-2:] == ["--", URL]
    assert "--ignore-config" in argv
    folder = get_settings().inbox_path / job["id"]
    audio = folder / "Uploader - song.mp3"
    info = json.loads((folder / "Uploader - song.info.json").read_text("utf-8"))
    assert info["apollo_job_id"] == job["id"]
    register_fields()
    media: Any = MediaFile(str(audio))
    assert media.title == "song"
    assert media.artist == "Uploader"
    assert media.apollo_source == URL
    assert media.apollo_needs_review == "1"
    assert job["progress"] == 100
    assert job["result"] == {
        "folder": job["id"],
        "downloaded": 1,
        "playlistTitle": None,
        "entries": [
            {
                "url": URL,
                "title": "song",
                "state": "succeeded",
                "path": f"{job['id']}/Uploader - song.mp3",
                "error": None,
            }
        ],
    }


def test_s9_1_1_2_bad_url(audio_fixtures: Path) -> None:
    fake = FakeYtDlp(audio_fixtures)
    payloads: list[dict[str, Any]] = [
        {"url": "file:///etc/passwd"},
        {"url": "--exec=x"},
        {"url": ""},
        {},
    ]
    with _client(fake) as client:
        for payload in payloads:
            response = _submit(client, payload)
            assert response.status_code == 422, payload
            assert response.json()["errors"][0]["pointer"] == "/payload/url"
        assert _jobs(client) == []
    assert fake.calls == []


def test_s9_1_1_3_unavailable(audio_fixtures: Path) -> None:
    fake = FakeYtDlp(audio_fixtures)
    for missing in ("yt-dlp", "ffmpeg"):
        with _client(fake, [t for t in _TOOLS if t != missing]) as client:
            response = _submit(client, {"url": URL})
            assert response.status_code == 409, response.text
            body = response.json()
            assert body["type"].endswith("capability-unavailable")
            assert missing in body["detail"]
            assert _jobs(client) == []
    assert fake.calls == []


def test_s9_1_1_4_failure(audio_fixtures: Path) -> None:
    fake = FakeYtDlp(audio_fixtures, {URL: "fail"})
    with _client(fake) as client:
        job = _download(client)
        log = client.get(f"/v1/jobs/{job['id']}").json()["log"]
    assert job["state"] == "failed"
    assert job["error"] == "boom"
    assert any(line["message"] == f"{URL}: boom" for line in log)
    assert _files() == []
    assert not (get_settings().inbox_path / job["id"]).exists()


def test_s9_1_1_5_cancel(audio_fixtures: Path) -> None:
    fake = FakeYtDlp(audio_fixtures, {URL: "hang"})
    with _client(fake) as client:
        job_id = _submit(client, {"url": URL}).json()["jobId"]
        deadline = time.monotonic() + 10.0
        while not fake.processes and time.monotonic() < deadline:
            time.sleep(0.05)
        assert fake.processes
        assert client.post(f"/v1/jobs/{job_id}/cancel").status_code == 202
        state = ""
        while state != "cancelled" and time.monotonic() < deadline:
            time.sleep(0.05)
            state = client.get(f"/v1/jobs/{job_id}").json()["state"]
        assert state == "cancelled"
    assert fake.processes[0].terminated
    assert _files() == []
    assert not (get_settings().inbox_path / job_id).exists()


def test_s9_1_1_6_projection(audio_fixtures: Path) -> None:
    fake = FakeYtDlp(audio_fixtures)
    with _client(fake) as client:
        job = _download(client)
        inbox = get_settings().inbox_path
        shutil.copyfile(audio_fixtures / "base.mp3", inbox / "plain.mp3")
        rows = {r["path"]: r for r in client.get("/v1/inbox").json()["items"]}
        downloaded = f"{job['id']}/Uploader - song.mp3"
        for row in (
            rows[downloaded],
            client.get("/v1/inbox/probe", params={"path": downloaded}).json(),
        ):
            assert (row["source"], row["jobId"]) == (URL, job["id"])
        for row in (
            rows["plain.mp3"],
            client.get("/v1/inbox/probe", params={"path": "plain.mp3"}).json(),
        ):
            assert (row["source"], row["jobId"]) == (None, None)

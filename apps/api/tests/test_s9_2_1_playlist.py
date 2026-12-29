"""S9.2.1: downloading a playlist."""

import json
import time
from pathlib import Path
from typing import Any

import pytest
from mediafile import MediaFile
from rn_forge.sqlalchemy.jobs import JobContext

from apollo_api.media.fields import register_fields
from apollo_api.platform.settings import get_settings
from tests.fake_ytdlp import Behaviour, FakeYtDlp
from tests.test_s9_1_1_download import _client, _download, _files, _submit

URL = "https://example.com/playlist/mix"
SONGS = [f"https://example.com/watch/{n}" for n in ("one", "two", "three")]


def _fake(
    audio_fixtures: Path,
    behaviours: dict[str, Behaviour] | None = None,
    urls: list[str] = SONGS,
) -> FakeYtDlp:
    entries = [{"url": url, "title": url.rsplit("/", 1)[-1]} for url in urls]
    return FakeYtDlp(audio_fixtures, behaviours, playlists={URL: entries})


def _spawned(fake: FakeYtDlp) -> list[str]:
    """Return the URLs downloaded, leaving out the listing call."""
    return [argv[-1] for argv in fake.calls if "--dump-single-json" not in argv]


def test_s9_2_1_1_playlist(
    audio_fixtures: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[tuple[int, int, str | None]] = []
    progress = JobContext.progress

    async def record(
        self: JobContext, done: int, total: int, note: str | None = None
    ) -> None:
        calls.append((done, total, note))
        await progress(self, done, total, note)

    monkeypatch.setattr(JobContext, "progress", record)
    fake = _fake(audio_fixtures)
    with _client(fake) as client:
        job = _download(client, URL)
    assert job["state"] == "succeeded", job
    listing = fake.calls[0]
    assert "--flat-playlist" in listing
    assert listing[-2:] == ["--", URL]
    assert _spawned(fake) == SONGS
    folder = get_settings().inbox_path / job["id"]
    assert len(list(folder.glob("*.mp3"))) == 3
    assert len(list(folder.glob("*.info.json"))) == 3
    register_fields()
    for position, (url, name) in enumerate(zip(SONGS, ("one", "two", "three")), 1):
        media: Any = MediaFile(str(folder / f"Uploader - {name}.mp3"))
        assert media.track == position
        assert media.apollo_source == url
        sidecar = folder / f"Uploader - {name}.info.json"
        assert json.loads(sidecar.read_text("utf-8"))["playlist_index"] == position
    assert calls[0] == (0, 1, "Listing")
    assert (100, 300, "1 of 3: one") in calls
    assert (200, 300, "2 of 3: two") in calls
    result = job["result"]
    assert (result["downloaded"], result["playlistTitle"]) == (3, "x")
    assert [e["state"] for e in result["entries"]] == ["succeeded"] * 3


def test_s9_2_1_2_partial(audio_fixtures: Path) -> None:
    fake = _fake(audio_fixtures, {SONGS[1]: "fail"})
    with _client(fake) as client:
        job = _download(client, URL)
        log = client.get(f"/v1/jobs/{job['id']}").json()["log"]
    assert job["state"] == "succeeded", job
    assert sorted(p.name for p in _files()) == [
        "Uploader - one.info.json",
        "Uploader - one.mp3",
        "Uploader - three.info.json",
        "Uploader - three.mp3",
    ]
    assert any(line["message"] == f"{SONGS[1]}: boom" for line in log)
    assert job["result"]["downloaded"] == 2
    assert [
        (e["url"], e["title"], e["state"], e["error"]) for e in job["result"]["entries"]
    ] == [
        (SONGS[0], "one", "succeeded", None),
        (SONGS[1], "two", "failed", "boom"),
        (SONGS[2], "three", "succeeded", None),
    ]
    assert job["result"]["entries"][1]["path"] is None


def test_s9_2_1_3_limit(audio_fixtures: Path) -> None:
    urls = [f"https://example.com/watch/{n}" for n in range(201)]
    fake = _fake(audio_fixtures, urls=urls)
    with _client(fake) as client:
        job = _download(client, URL)
    assert job["state"] == "failed", job
    assert job["error"] == "playlist has 201 entries; the limit is 200"
    [argv] = fake.calls
    assert "--dump-single-json" in argv
    assert not (get_settings().inbox_path / job["id"]).exists()


def test_s9_2_1_4_all_failed(audio_fixtures: Path) -> None:
    behaviours: dict[str, Behaviour] = {url: "fail" for url in SONGS}
    fake = _fake(audio_fixtures, behaviours)
    with _client(fake) as client:
        job = _download(client, URL)
    assert job["state"] == "failed", job
    assert job["error"] == "boom"
    assert _spawned(fake) == SONGS
    assert not (get_settings().inbox_path / job["id"]).exists()


def test_s9_2_1_5_cancel(audio_fixtures: Path) -> None:
    fake = _fake(audio_fixtures, {SONGS[1]: "hang"})
    with _client(fake) as client:
        job_id = _submit(client, {"url": URL}).json()["jobId"]
        deadline = time.monotonic() + 10.0
        while len(fake.processes) < 2 and time.monotonic() < deadline:
            time.sleep(0.05)
        assert len(fake.processes) == 2
        assert client.post(f"/v1/jobs/{job_id}/cancel").status_code == 202
        state = ""
        while state != "cancelled" and time.monotonic() < deadline:
            time.sleep(0.05)
            state = client.get(f"/v1/jobs/{job_id}").json()["state"]
        assert state == "cancelled"
    assert fake.processes[1].terminated
    assert _spawned(fake) == SONGS[:2]
    assert sorted(p.name for p in _files()) == [
        "Uploader - one.info.json",
        "Uploader - one.mp3",
    ]

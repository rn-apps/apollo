"""S10.2.1: replace a track's or a staged file's audio."""

import os
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from mediafile import MediaFile
from rn_forge.commons import Process

from apollo_api.app import create_app
from apollo_api.media.fields import register_fields
from apollo_api.platform.settings import get_settings
from tests.audio_tools import AudioRunner, long_audio
from tests.conftest import TrackSpec
from tests.fake_ytdlp import FakeYtDlp
from tests.test_s8_1_1_inbox import _stage  # pyright: ignore[reportPrivateUsage]
from tests.test_s14_2_1_undo import (
    _apply,  # pyright: ignore[reportPrivateUsage]
    _entries,  # pyright: ignore[reportPrivateUsage]
    _setup,  # pyright: ignore[reportPrivateUsage]
    _undo,  # pyright: ignore[reportPrivateUsage]
    _wait,  # pyright: ignore[reportPrivateUsage]
)

Build = Callable[[Sequence[TrackSpec]], Path]

URL = "https://example.com/watch/song"
_PICTURE = b"\x89PNG\r\n\x1a\n" + b"\0" * 32
_STAMPS = ("apollo_replaced_at", "apollo_hires", "apollo_quality")


def _track(fixture_library: Build, ext: str = "mp3") -> Path:
    """Build a library of one 12 s track with artwork and two genres."""
    root = fixture_library(
        [{"title": "One", "artist": "A", "album": "X", "genre": "Rock", "ext": ext}]
    )
    path = root / "Rock" / "A" / "X" / f"One.{ext}"
    long_audio(path)
    if ext == "mp3":
        _at_128k(path)
    _tag(
        path,
        title="One",
        artist="A",
        albumartist="A",
        album="X",
        genres=["Rock", "Pop"],
        art=_PICTURE,
    )
    return root


def _at_128k(path: Path) -> None:
    """Write the 12 s tone as a 128 kbps MP3; a mono one defaults to 64."""
    Process.execute(
        "mp3-128k",
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=12",
        "-b:a",
        "128k",
        str(path),
    )


def _tag(path: Path, **tags: Any) -> None:
    media = _media(path)
    for key, value in tags.items():
        setattr(media, key, value)
    media.save()


def _source(folder: Path, name: str, seconds: int = 12, **tags: Any) -> Path:
    """Write a source file outside every folder apollo manages."""
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / name
    long_audio(path, seconds, **tags)
    return path


def _staged(fixture_library: Build) -> Path:
    """Stage one 12 s file as `a.mp3`."""
    path = _stage(fixture_library, ["a.mp3"]) / "a.mp3"
    long_audio(path, title="Staged")
    return path


def _media(path: Path) -> Any:
    register_fields()
    return MediaFile(str(path))


def _values(app: Any, track_id: int) -> dict[str, Any]:
    """Read the replace stamps the index holds for a track."""

    def read(lib: Any) -> dict[str, Any]:
        item = lib.get_item(track_id)
        return {key: item.get(key) for key in _STAMPS}

    return app.state.library.submit(read).result()


def _replace(client: TestClient, url: str, **body: Any) -> dict[str, Any]:
    """Preview, apply against the token and wait for the job."""
    plan = client.post(url, json=body)
    assert plan.status_code == 200, plan.text
    response = client.post(
        url, json={**body, "dryRun": False, "planToken": plan.json()["planToken"]}
    )
    assert response.status_code == 202, response.text
    return _wait(client, response.json()["jobId"])


def _codes(response: Any) -> list[str]:
    assert response.status_code == 200, response.text
    return [r["code"] for r in response.json()["refusals"]]


def test_s10_2_1_1_preview(fixture_library: Build, tmp_path: Path) -> None:
    root = _track(fixture_library)
    source = _source(tmp_path / "sources", "better.flac")
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        before = (path.read_bytes(), source.read_bytes())
        response = client.post(
            f"/v1/tracks/{track_id}/replace", json={"sourcePath": str(source)}
        )
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["refusals"] == []
        assert body["affected"] == 1
        [item] = body["items"]
        assert item["id"] == track_id
        assert item["before"] == {
            "source": str(path),
            "format": "mp3",
            "bitrate": "128 kbps",
            "sample rate": "44.1 kHz",
            "length": item["before"]["length"],
        }
        assert item["before"]["length"].startswith("0:12.")
        assert item["after"]["source"] == str(source.resolve())
        assert item["after"]["format"] == "flac"
        assert item["after"]["length"] == "0:12.00"
        assert item["relocation"] == {
            "from": str(path),
            "to": str(path.with_suffix(".flac")),
        }
        candidate = body["candidate"]
        assert candidate["format"] == "flac"
        assert candidate["samplerate"] == 44100
        assert candidate["bitdepth"] == 16
        assert candidate["channels"] == 1
        assert candidate["length"] == 12.0
        assert candidate["bitrate"] > 0
        assert (path.read_bytes(), source.read_bytes()) == before
        assert not path.with_suffix(".flac").exists()
        assert client.get("/v1/jobs").json()["items"] == []


def test_s10_2_1_2_apply(fixture_library: Build, tmp_path: Path) -> None:
    root = _track(fixture_library)
    source = _source(
        tmp_path / "sources", "better.flac", title="Other", comments="from source"
    )
    given = source.read_bytes()
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        original = path.read_bytes()
        job = _replace(client, f"/v1/tracks/{track_id}/replace", sourcePath=str(source))
        assert job["state"] == "succeeded", job
        assert job["type"] == "replace"
        new = path.with_suffix(".flac")
        assert job["result"]["path"] == str(new)
        assert new.is_file() and not path.exists()
        media = _media(new)
        assert media.title == "One"
        assert media.genres == ["Rock", "Pop"]
        assert media.art == _PICTURE
        assert media.comments is None
        assert source.read_bytes() == given
        [entry] = _entries(client, app, job["result"]["batchId"])
        assert entry.state == "done"
        assert (entry.path_before, entry.path_after) == (str(path), str(new))
        assert Path(entry.backup_path).read_bytes() == original
        assert Path(entry.backup_path).is_relative_to(
            get_settings().trash_path.resolve()
        )
        track = client.get(f"/v1/tracks/{track_id}").json()
        assert track["path"] == str(new)
        assert track["filesize"] == new.stat().st_size
        assert track["apolloQuality"] == "lossless"
        values = _values(app, track_id)
        assert int(values["apollo_replaced_at"]) > 0
        assert int(values["apollo_hires"]) == 0
        assert not (get_settings().work_path / "replace" / job["id"]).exists()


def test_s10_2_1_3_gate(fixture_library: Build, tmp_path: Path) -> None:
    root = _track(fixture_library, "flac")
    sources = tmp_path / "sources"
    short = _source(sources, "short.flac", 8)
    lossy = _source(sources, "lossy.mp3")
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        url = f"/v1/tracks/{track_id}/replace"
        for source, code in ((short, "duration-mismatch"), (lossy, "lower-quality")):
            response = client.post(url, json={"sourcePath": str(source)})
            assert _codes(response) == [code]
            assert response.json()["items"] == []
            assert response.json()["affected"] == 0
            refused = client.post(
                url,
                json={
                    "sourcePath": str(source),
                    "dryRun": False,
                    "planToken": response.json()["planToken"],
                },
            )
            assert refused.status_code == 409, refused.text
            assert refused.json()["detail"] == response.json()["refusals"][0]["message"]
            forced = client.post(url, json={"sourcePath": str(source), "force": True})
            assert _codes(forced) == []
            assert len(forced.json()["items"]) == 1
        messages = client.post(url, json={"sourcePath": str(short)}).json()["refusals"]
        assert messages[0]["message"] == (
            "duration mismatch: current=12.000s proposed=8.000s"
        )
        other = path.with_suffix(".mp3")
        other.write_bytes(b"someone else's file")
        for force in (False, True):
            response = client.post(url, json={"sourcePath": str(lossy), "force": force})
            assert "destination-exists" in _codes(response), force
            assert response.json()["items"] == []
        job = _replace(client, url, sourcePath=str(short), force=True)
        assert job["state"] == "succeeded", job
        assert other.read_bytes() == b"someone else's file"


def test_s10_2_1_4_sources(fixture_library: Build, tmp_path: Path) -> None:
    root = _track(fixture_library)
    staged = _staged(fixture_library)
    settings = get_settings()
    inbox = settings.inbox_path.resolve()
    outside = _source(tmp_path / "sources", "good.mp3")
    in_library = root / "Rock" / "A" / "X" / "two.mp3"
    long_audio(in_library)
    settings.trash_path.mkdir(parents=True, exist_ok=True)
    in_trash = _source(settings.trash_path.resolve(), "old.mp3")
    link = tmp_path / "sources" / "link.mp3"
    link.symlink_to(outside)
    (inbox / "link.mp3").symlink_to(outside)
    (inbox / "out").symlink_to(outside.parent)
    fifo = tmp_path / "sources" / "pipe.mp3"
    os.mkfifo(fifo)
    text = tmp_path / "sources" / "notes.txt"
    text.write_text("not audio")
    garbage = tmp_path / "sources" / "broken.mp3"
    garbage.write_text("not audio")
    cases: list[tuple[str, str]] = [
        ("", "is not a path"),
        ("a\0.mp3", "is not a path"),
        (str(tmp_path / "sources" / "missing.mp3"), "does not exist"),
        (str(in_library), "is in a folder apollo manages"),
        (str(in_trash), "is in a folder apollo manages"),
        (str(link), "is a symbolic link"),
        ("link.mp3", "is a symbolic link"),
        ("out/good.mp3", "leaves the inbox"),
        (str(tmp_path / "sources"), "is not a regular file"),
        (str(fifo), "is not a regular file"),
        (str(text), "is not an audio file"),
        (str(garbage), "cannot be decoded"),
    ]
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        for url, extra, own in (
            (f"/v1/tracks/{track_id}/replace", {}, (str(path), "apollo manages")),
            (
                "/v1/inbox/replace",
                {"path": "a.mp3"},
                (str(staged), "is the file being replaced"),
            ),
        ):
            for raw, why in [*cases, own]:
                response = client.post(url, json={**extra, "sourcePath": raw})
                assert response.status_code == 422, (raw, response.text)
                assert response.json()["type"] == "/problems/invalid-source", raw
                assert why in response.json()["detail"], raw
            for body in ({}, {"sourcePath": str(outside), "sourceUrl": URL}):
                response = client.post(url, json={**extra, **body})
                assert response.status_code == 422, response.text
                assert "give one of" in response.json()["detail"]
            response = client.post(
                url, json={**extra, "sourceUrl": "file:///etc/hosts"}
            )
            assert response.status_code == 422, response.text
            [error] = response.json()["errors"]
            assert "must be an http or https URL" in error.values()


def test_s10_2_1_5_url(
    fixture_library: Build, audio_fixtures: Path, tmp_path: Path
) -> None:
    root = _track(fixture_library)
    sources = tmp_path / "sources"
    short = _source(sources, "short.flac", 8)
    good = _source(sources, "good.flac")
    work = get_settings().work_path / "replace"
    cases = (
        (FakeYtDlp(audio_fixtures, {URL: "fail"}), "boom"),
        (FakeYtDlp(audio_fixtures, source=short), "duration mismatch"),
    )
    for fake, message in cases:
        app = create_app(runner=AudioRunner(), spawn=fake)
        with TestClient(app) as client:
            track_id, path = _setup(client, app, root)
            original = path.read_bytes()
            url = f"/v1/tracks/{track_id}/replace"
            preview = client.post(url, json={"sourceUrl": URL}).json()
            assert preview["candidate"] is None
            assert preview["refusals"] == []
            assert preview["items"][0]["after"] == {"source": URL}
            assert fake.calls == []
            job = _replace(client, url, sourceUrl=URL)
            assert job["state"] == "failed", job
            assert message in job["error"]
            log = client.get(f"/v1/jobs/{job['id']}").json()["log"]
            assert any(
                line["level"] == "error" and message in line["message"] for line in log
            )
            assert path.read_bytes() == original
            assert list(work.glob("*")) == []
    fake = FakeYtDlp(audio_fixtures, source=good)
    app = create_app(runner=AudioRunner(), spawn=fake)
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)
        job = _replace(client, f"/v1/tracks/{track_id}/replace", sourceUrl=URL)
        assert job["state"] == "succeeded", job
        [argv] = fake.calls
        assert argv[argv.index("--audio-format") + 1] == (
            "flac>flac/mp3>mp3/m4a>m4a/mp3"
        )
        assert argv[-1] == URL
        assert job["progress"] == 100
        assert _media(path.with_suffix(".flac")).title == "One"
        assert list(work.glob("*")) == []


def test_s10_2_1_6_inbox(fixture_library: Build, tmp_path: Path) -> None:
    staged = _staged(fixture_library)
    original = staged.read_bytes()
    source = _source(tmp_path / "sources", "better.flac", art=_PICTURE)
    app = create_app(runner=AudioRunner(icloud="1\n"))
    with TestClient(app) as client:
        job = _replace(
            client, "/v1/inbox/replace", path="a.mp3", sourcePath=str(source)
        )
        assert job["state"] == "succeeded", job
        assert job["result"]["path"] == "a.flac"
        new = staged.with_suffix(".flac")
        assert new.is_file() and not staged.exists()
        assert source.is_file()
        media = _media(new)
        assert media.title == "Staged"
        assert media.art is None
        [entry] = _entries(client, app, job["result"]["batchId"])
        assert entry.item_id is None
        assert Path(entry.backup_path).read_bytes() == original


def test_s10_2_1_7_undo(fixture_library: Build, tmp_path: Path) -> None:
    staged = _staged(fixture_library)
    root = _track(fixture_library)
    source = _source(tmp_path / "sources", "better.flac")
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        track_id, path = _setup(client, app, root)

        def mark(lib: Any) -> None:
            item = lib.get_item(track_id)
            item["apollo_quality"] = "lossy-low"
            item.store()

        app.state.library.submit(mark).result()
        stamps = _values(app, track_id)
        assert stamps["apollo_replaced_at"] is None
        for url, extra, file in (
            (f"/v1/tracks/{track_id}/replace", {}, path),
            ("/v1/inbox/replace", {"path": "a.mp3"}, staged),
        ):
            original = file.read_bytes()
            job = _replace(client, url, sourcePath=str(source), **extra)
            assert job["state"] == "succeeded", job
            new = file.with_suffix(".flac")
            preview = _undo(client, job["result"]["batchId"]).json()
            assert preview["refusals"] == [], preview
            [item] = preview["items"]
            assert item["relocation"]["to"] == str(file)
            file.write_bytes(b"in the way")
            blocked = _undo(client, job["result"]["batchId"]).json()
            assert blocked["refusals"][0]["message"] == f"{file} exists again"
            file.unlink()
            assert _apply(client, job["result"]["batchId"])["state"] == "succeeded"
            assert file.read_bytes() == original
            assert not new.exists()
        track = client.get(f"/v1/tracks/{track_id}").json()
        assert track["path"] == str(path)
        assert track["filesize"] == path.stat().st_size
        assert _values(app, track_id) == stamps


def test_s10_2_1_8_refusals(
    fixture_library: Build, audio_fixtures: Path, tmp_path: Path
) -> None:
    _staged(fixture_library)
    root = _track(fixture_library)
    source = _source(tmp_path / "sources", "better.flac")
    body = {"sourcePath": str(source)}
    targets: tuple[tuple[str, dict[str, str]], ...]

    def refused(response: Any) -> None:
        assert response.status_code == 409, response.text
        assert response.json()["type"] == "/problems/capability-unavailable"

    app = create_app(runner=AudioRunner(missing=("ffmpeg",)))
    with TestClient(app) as client:
        track_id, _ = _setup(client, app, root)
        targets = (
            (f"/v1/tracks/{track_id}/replace", {}),
            ("/v1/inbox/replace", {"path": "a.mp3"}),
        )
        for url, extra in targets:
            refused(client.post(url, json={**body, **extra}))
    app = create_app(
        runner=AudioRunner(missing=("yt-dlp",)), spawn=FakeYtDlp(audio_fixtures)
    )
    with TestClient(app) as client:
        for url, extra in targets:
            refused(client.post(url, json={"sourceUrl": URL, **extra}))
    app = create_app(runner=AudioRunner(icloud="1\n"))
    with TestClient(app) as client:
        refused(client.post(targets[0][0], json=body))
    app = create_app(runner=AudioRunner())
    with TestClient(app) as client:
        for url, extra in targets:
            given = {**body, **extra}
            token = client.post(url, json=given).json()["planToken"]
            st = source.stat()
            os.utime(source, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000_000))
            for extra_token in ({"planToken": token}, {}):
                stale = client.post(url, json={**given, **extra_token, "dryRun": False})
                assert stale.status_code == 409, stale.text
                assert stale.json()["type"] == "/problems/plan-stale"
        generic = client.post("/v1/jobs", json={"type": "replace"})
        assert generic.status_code == 422
        assert "queued through its own route" in generic.json()["detail"]
        assert client.get("/v1/jobs").json()["items"] == []

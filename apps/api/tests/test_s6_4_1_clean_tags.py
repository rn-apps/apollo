"""S6.4.1: preview, apply and undo the removal of native tags no field maps."""

import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from mutagen.flac import FLAC
from mutagen.id3 import APIC, COMM, ID3, SYLT, TCON, TIT2, TPE1, TSSE, TXXX
from mutagen.mp4 import MP4, MP4FreeForm
from rn_forge.commons.testing import FakeRunner
from sqlalchemy import select

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from apollo_api.platform.models import AuditEntry
from tests.conftest import TrackSpec

_MP3: TrackSpec = {"title": "One", "artist": "A", "album": "X", "genre": "Rock"}
_M4A: TrackSpec = {**_MP3, "title": "Two", "ext": "m4a"}
_FLAC: TrackSpec = {**_MP3, "title": "Three", "ext": "flac"}
_SMPB = "----:com.apple.iTunes:iTunSMPB"


def _scan(client: TestClient, app: Any, root: Path) -> dict[str, tuple[int, Path]]:
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
    items = client.get("/v1/tracks").json()["items"]
    return {Path(i["path"]).suffix: (i["id"], Path(i["path"])) for i in items}


def _entries(client: TestClient, app: Any) -> list[Any]:
    async def read() -> list[Any]:
        async with app.state.sessions() as session:
            query = select(AuditEntry).order_by(AuditEntry.created_at)
            return list((await session.execute(query)).scalars())

    return client.portal.call(read)  # type: ignore[union-attr]


def _clean(client: TestClient, track_id: int, **body: Any) -> Any:
    return client.post(f"/v1/tracks/{track_id}/clean-tags", json=body)


def _preview(client: TestClient, track_id: int) -> Any:
    response = _clean(client, track_id)
    assert response.status_code == 200
    return response.json()


def _apply(client: TestClient, track_id: int) -> Any:
    token = _preview(client, track_id)["planToken"]
    response = _clean(client, track_id, dryRun=False, planToken=token)
    assert response.status_code == 200
    return response.json()


def _wait(client: TestClient, job_id: str) -> dict[str, Any]:
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        body: dict[str, Any] = client.get(f"/v1/jobs/{job_id}").json()
        if body["state"] in {"succeeded", "failed"}:
            return body
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish")


def _dirty_mp3(path: Path) -> None:
    tags = ID3(path)
    tags.add(TXXX(encoding=3, desc="junk", text=["x"]))
    tags.setall("TPE1", [TPE1(encoding=3, text=["A", "B"])])
    tags.save(path, v1=2)


def _has_v1(path: Path) -> bool:
    return path.read_bytes()[-128:].startswith(b"TAG")


def test_s6_4_1_1_preview(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library([_MP3])
    path = next(root.rglob("*.mp3"))
    _dirty_mp3(path)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, _ = _scan(client, app, root)[".mp3"]
        before = path.read_bytes()
        plan = _preview(client, track_id)
        assert plan["affected"] == 3
        [item] = plan["items"]
        assert item["before"] == {
            "TXXX:junk": "x",
            "TPE1": ["A", "B"],
            "ID3v1": "present",
        }
        assert item["after"] == {"TXXX:junk": None, "TPE1": "A", "ID3v1": None}
        assert path.read_bytes() == before


def test_s6_4_1_1b_known_kept(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library([_MP3, _M4A, _FLAC])
    mp3 = next(root.rglob("*.mp3"))
    tags = ID3(mp3)
    tags.add(TXXX(encoding=3, desc="LABELS", text=["L1", "L2"]))
    tags.add(TXXX(encoding=3, desc="replaygain_track_gain", text=["-1.00 dB"]))
    tags.add(COMM(encoding=3, lang="eng", desc="iTunSMPB", text=[" 00000000"]))
    tags.add(APIC(encoding=3, mime="image/png", type=3, desc="c", data=b"png"))
    tags.add(TSSE(encoding=3, text=["enc"]))
    lines = [("a", 0), ("b", 1000)]
    tags.add(SYLT(encoding=3, lang="eng", format=2, type=1, desc="", text=lines))
    tags.setall("TCON", [TCON(encoding=3, text=["Rock", "Pop"])])
    tags.save(mp3)
    m4a = next(root.rglob("*.m4a"))
    atoms = MP4(m4a)
    atoms[_SMPB] = [MP4FreeForm(b" 00000000")]
    atoms.save()
    flac = next(root.rglob("*.flac"))
    comments = FLAC(flac)
    comments["YEAR"] = ["1999"]
    comments.save()
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        for track_id, _ in _scan(client, app, root).values():
            plan = _preview(client, track_id)
            assert plan["items"] == []
            assert plan["affected"] == 0


def test_s6_4_1_1c_migrated(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library([_MP3])
    path = next(root.rglob("*.mp3"))
    tags = ID3(path)
    tags.delall("TIT2")
    tags.save(path, v1=0)
    block = b"TAG" + b"Old Title".ljust(30, b"\0") + bytes(30 + 30 + 4 + 30 + 1)
    assert len(block) == 128
    with path.open("ab") as stream:
        stream.write(block)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, _ = _scan(client, app, root)[".mp3"]
        [item] = _preview(client, track_id)["items"]
        assert item["before"] == {"ID3v1": "present", "TIT2": None}
        assert item["after"] == {"ID3v1": None, "TIT2": "Old Title"}
        _apply(client, track_id)
        assert ID3(path, load_v1=False).getall("TIT2") == [
            TIT2(encoding=3, text=["Old Title"])
        ]
        assert not _has_v1(path)


def test_s6_4_1_2_apply(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library([_MP3])
    path = next(root.rglob("*.mp3"))
    _dirty_mp3(path)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, _ = _scan(client, app, root)[".mp3"]
        original = path.read_bytes()
        done = _apply(client, track_id)
        tags = ID3(path, load_v1=False)
        assert tags.getall("TXXX:junk") == []
        assert tags["TPE1"].text == ["A"]
        assert not _has_v1(path)
        [entry] = _entries(client, app)
        assert (entry.op, entry.state) == ("file_replace", "done")
        assert entry.batch_id == done["batchId"]
        assert Path(entry.backup_path).read_bytes() == original
        assert done["track"]["artist"] == "A"
        assert client.get(f"/v1/tracks/{track_id}").json()["artist"] == "A"
        assert _preview(client, track_id)["items"] == []


def test_s6_4_1_3_byte_reversible(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library([_MP3])
    path = next(root.rglob("*.mp3"))
    _dirty_mp3(path)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, _ = _scan(client, app, root)[".mp3"]
        original = path.read_bytes()
        batch = _apply(client, track_id)["batchId"]
        assert path.read_bytes() != original
        url = f"/v1/audit/batches/{batch}/undo"
        preview = client.post(url, json={}).json()
        response = client.post(
            url, json={"dryRun": False, "planToken": preview["planToken"]}
        )
        assert response.status_code == 202
        assert _wait(client, response.json()["jobId"])["state"] == "succeeded"
        assert path.read_bytes() == original


def test_s6_4_1_4_clean_file(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library([_MP3])
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, path = _scan(client, app, root)[".mp3"]
        before = path.read_bytes()
        plan = _preview(client, track_id)
        assert (plan["items"], plan["affected"]) == ([], 0)
        assert _apply(client, track_id)["batchId"]
        assert _entries(client, app) == []
        assert path.read_bytes() == before


def test_s6_4_1_5_m4a_flac(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library([_M4A, _FLAC])
    m4a = next(root.rglob("*.m4a"))
    atoms = MP4(m4a)
    atoms["----:com.apple.iTunes:junk"] = [MP4FreeForm(b"x")]
    atoms.save()
    flac = next(root.rglob("*.flac"))
    comments = FLAC(flac)
    comments["junk"] = ["y"]
    comments.save()
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        tracks = _scan(client, app, root)
        for suffix, key, value in (
            (".m4a", "----:com.apple.iTunes:junk", "x"),
            (".flac", "junk", "y"),
        ):
            track_id = tracks[suffix][0]
            [item] = _preview(client, track_id)["items"]
            assert (item["before"], item["after"]) == ({key: value}, {key: None})
            _apply(client, track_id)
            assert _preview(client, track_id)["items"] == []
    assert "----:com.apple.iTunes:junk" not in MP4(m4a)
    assert "junk" not in FLAC(flac)


def test_s6_4_1_6_guards(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library([_MP3])
    path = next(root.rglob("*.mp3"))
    _dirty_mp3(path)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        track_id, _ = _scan(client, app, root)[".mp3"]
        before = path.read_bytes()
        stale = _clean(client, track_id, dryRun=False, planToken="stale")
        assert stale.status_code == 409
        assert stale.json()["type"] == "/problems/plan-stale"
        assert path.read_bytes() == before
        path.unlink()
        missing = _clean(client, track_id)
        assert missing.status_code == 409
        assert missing.json()["type"] == "/problems/file-missing"
        assert _clean(client, track_id + 999).status_code == 404


def test_s6_4_1_7_labels_stored(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library([_MP3, _M4A, _FLAC])
    mp3 = next(root.rglob("*.mp3"))
    tags = ID3(mp3)
    tags.add(TXXX(encoding=3, desc="LABELS", text=["L1", "L2"]))
    tags.save(mp3)
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        tracks = _scan(client, app, root)
        labels = {
            suffix: client.get(f"/v1/tracks/{track_id}").json()["labels"]
            for suffix, (track_id, _) in tracks.items()
        }
        assert labels == {".mp3": ["L1", "L2"], ".m4a": [], ".flac": []}
        for suffix, value in ((".mp3", ["L3", "L4"]), (".flac", ["L5"])):
            url = f"/v1/tracks/{tracks[suffix][0]}"
            changes = {"changes": {"labels": value}}
            token = client.patch(url, json=changes).json()["planToken"]
            done = client.patch(
                url, json={**changes, "dryRun": False, "planToken": token}
            )
            assert done.status_code == 200
            assert client.get(url).json()["labels"] == value
        url = f"/v1/tracks/{tracks['.m4a'][0]}"
        changes = {"changes": {"mood": "Calm"}}
        token = client.patch(url, json=changes).json()["planToken"]
        done = client.patch(url, json={**changes, "dryRun": False, "planToken": token})
        assert done.status_code == 200
        final = _scan(client, app, root)
    assert ID3(final[".mp3"][1])["TXXX:LABELS"].text == ["L3", "L4"]
    assert "----:com.apple.iTunes:LABELS" not in MP4(final[".m4a"][1])

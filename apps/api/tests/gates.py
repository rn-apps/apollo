"""The acceptance gates of F15.1: read-only checks of a library folder.

Each gate expects the caller to have pointed the settings at the folder, with `gate_env`.
"""

import hashlib
import os
import shutil
import time
import warnings
from collections.abc import Callable
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import Any

import pytest
from beets.library import Library
from fastapi import FastAPI
from fastapi.testclient import TestClient
from mediafile import MediaFile
from rn_forge.commons import Process, YamlUtils

from apollo_api.index.actor import open_library_actor
from apollo_api.index.mutations import reread_item
from apollo_api.index.scan import audio_paths, scan_paths
from apollo_api.media.fields import register_fields
from apollo_api.platform.runtime import prepare
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.relocate import plan_relocation

# Seconds one job may take.
_JOB_TIMEOUT = 600.0

# Refusals that still mean the file is not where its tags say.
_DIFFERENCES = {"destination-exists", "destination-taken"}


@dataclass(frozen=True)
class Fidelity:
    """What the relocation plan says about a library; paths are relative to it."""

    tracks: int
    moves: list[tuple[str, str]]
    accepted: list[tuple[str, str, str]]
    refusals: list[tuple[int, str, str]]


def snapshot_files(root: Path) -> dict[str, tuple[int, int]]:
    """Return the size and `mtime_ns` of every file below `root`."""
    found: dict[str, tuple[int, int]] = {}
    for path in root.rglob("*"):
        if path.is_file():
            status = path.stat()
            found[str(path.relative_to(root))] = (status.st_size, status.st_mtime_ns)
    return found


def read_exceptions(path: Path | None) -> dict[str, str]:
    """Return the accepted paths and their reasons; a missing file accepts none."""
    if path is None or not path.is_file():
        return {}
    data = YamlUtils.read_file(path) or {}
    return {str(e["path"]): str(e["reason"]) for e in data.get("exceptions") or []}


def _on_library[T](fn: Callable[[Library], T]) -> T:
    settings = get_settings()
    prepare(settings)
    actor = open_library_actor(settings)
    try:
        return actor.submit(fn).result()
    finally:
        actor.close()


def _fidelity(lib: Library, root: Path, exceptions: dict[str, str]) -> Fidelity:
    scan_paths(lib, root)
    items = list(lib.items())
    plan = plan_relocation(lib, items, root)
    reasons = {(root / path).resolve(): why for path, why in exceptions.items()}
    differences = [
        (Path(move.relocation.source), Path(move.relocation.destination))
        for move in plan.items
        if move.relocation is not None
    ]
    by_id = {item.id: item for item in items}
    differences += [
        (
            Path(str(by_id[refusal.id].filepath)),
            Path(os.fsdecode(by_id[refusal.id].destination())),
        )
        for refusal in plan.refusals
        if refusal.code in _DIFFERENCES
    ]
    result = Fidelity(
        len(items), [], [], [(r.id, r.code, r.message) for r in plan.refusals]
    )
    for source, destination in sorted(differences):
        current = str(source.relative_to(root))
        target = os.path.relpath(destination, root)
        reason = reasons.get(source.resolve())
        if reason is None:
            result.moves.append((current, target))
        else:
            result.accepted.append((current, target, reason))
    return result


def check_fidelity(library: Path, exceptions: dict[str, str]) -> Fidelity:
    """Index the library and report every track the relocation plan would move."""
    return _on_library(
        partial(_fidelity, root=library.resolve(), exceptions=exceptions)
    )


def write_report(result: Fidelity, path: Path) -> None:
    """Write the result as Markdown."""
    lines = [
        "# Path fidelity",
        "",
        f"- Tracks: {result.tracks}",
        f"- Unaccepted moves: {len(result.moves)}",
        f"- Accepted: {len(result.accepted)}",
        f"- Refused: {len(result.refusals)}",
        "",
        "## Unaccepted moves",
        "",
        *(f"- `{current}` -> `{target}`" for current, target in result.moves),
        "",
        "## Accepted",
        "",
        *(f"- `{c}` -> `{t}`: {why}" for c, t, why in result.accepted),
        "",
        "## Refused",
        "",
        *(f"- track {i}, {code}: {message}" for i, code, message in result.refusals),
    ]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def rescan(library: Path) -> int:
    """Scan twice; return how many tracks the second scan added."""
    root = library.resolve()

    def twice(lib: Library) -> int:
        scan_paths(lib, root)
        return scan_paths(lib, root)

    return _on_library(twice)


def gate_env(monkeypatch: pytest.MonkeyPatch, library: Path, state: Path) -> None:
    """Point the settings at a library and a state folder."""
    monkeypatch.setenv("APOLLO_LIBRARY_ROOT", str(library))
    monkeypatch.setenv("APOLLO_STATE_DIR", str(state))
    get_settings.cache_clear()


def source_library() -> Path | None:
    """Return the folder `APOLLO_GATE_LIBRARY` names, if any."""
    value = os.environ.get("APOLLO_GATE_LIBRARY")
    return Path(value).expanduser().resolve() if value else None


def out_dir(tmp_path: Path) -> Path:
    """Return the report folder, never one inside the source library."""
    value = os.environ.get("APOLLO_GATE_OUT")
    out = Path(value).expanduser().resolve() if value else tmp_path / "out"
    source = source_library()
    if source is not None and out.resolve().is_relative_to(source):
        pytest.fail(f"APOLLO_GATE_OUT={out} is inside the library", pytrace=False)
    out.mkdir(parents=True, exist_ok=True)
    return out


@dataclass(frozen=True)
class TrackState:
    """What one file holds: its tags, pictures, audio stream and bytes."""

    tags: dict[str, str]
    art: str | None
    audio: str
    sha256: str


def copy_sample(source: Path, dest: Path, size: int) -> list[Path]:
    """Copy `size` evenly spaced audio files to `dest`, keeping their relative paths."""
    paths = audio_paths(source)
    if len(paths) > size:
        paths = [paths[i * len(paths) // size] for i in range(size)]
    copies: list[Path] = []
    for path in paths:
        copy = dest / path.relative_to(source)
        copy.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, copy)
        copies.append(copy)
    return copies


def _ffmpeg(*args: str) -> str:
    return Process.execute("gate-ffmpeg", "ffmpeg", "-v", "error", *args).stdout or ""


def _state(path: Path) -> TrackState:
    media: Any = MediaFile(str(path))
    tags = {
        field: repr(getattr(media, field))
        for field in MediaFile.fields()
        if field not in {"art", "images"}
    }
    art = "".join(
        hashlib.sha1(image.data, usedforsecurity=False).hexdigest()
        for image in media.images or []
    )
    audio = _ffmpeg("-i", str(path), "-map", "0:a", "-c", "copy", "-f", "md5", "-")
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return TrackState(tags, art or None, audio.strip(), digest)


def capture(root: Path) -> dict[str, TrackState]:
    """Return the state of every audio file below `root`, by relative path."""
    register_fields()
    return {str(p.relative_to(root)): _state(p) for p in audio_paths(root)}


def differences(
    before: dict[str, TrackState], after: dict[str, TrackState], *, exact: bool
) -> list[str]:
    """Name each path added, removed or changed; `exact` also compares the bytes."""
    lines: list[str] = []
    for path in sorted(before.keys() | after.keys()):
        old, new = before.get(path), after.get(path)
        if old is None or new is None:
            lines.append(f"{path}: {'added' if old is None else 'removed'}")
            continue
        fields = [
            name
            for name in sorted(old.tags.keys() | new.tags.keys())
            if old.tags.get(name) != new.tags.get(name)
        ]
        fields += [n for n in ("art", "audio") if getattr(old, n) != getattr(new, n)]
        if exact and old.sha256 != new.sha256:
            fields.append("sha256")
        if fields:
            lines.append(f"{path}: changed {', '.join(fields)}")
    return lines


def _ok(response: Any) -> Any:
    assert response.is_success, f"{response.url}: {response.text}"
    return response.json()


def _job(client: TestClient, submitted: Any) -> str:
    """Wait for the submitted job to succeed; return its id."""
    job_id = str(_ok(submitted)["jobId"])
    deadline = time.monotonic() + _JOB_TIMEOUT
    while time.monotonic() < deadline:
        job = _ok(client.get(f"/v1/jobs/{job_id}"))
        if job["state"] not in {"pending", "running"}:
            assert job["state"] == "succeeded", f"{job['type']} job: {job['error']}"
            return job_id
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish")


def _post(client: TestClient, url: str, **body: Any) -> str:
    """Preview, apply against the token and wait for the job."""
    token = _ok(client.post(url, json=body))["planToken"]
    applied = client.post(url, json={**body, "dryRun": False, "planToken": token})
    return _job(client, applied)


def _undo(client: TestClient, job_id: str) -> None:
    """Undo the job's batches, newest first."""
    page = _ok(client.get("/v1/audit/batches", params={"jobId": job_id}))
    assert page["items"], f"job {job_id} made no audit batch"
    for batch in page["items"]:
        _post(client, f"/v1/audit/batches/{batch['batchId']}/undo")


def _bulk_set(client: TestClient, field: str, value: str | list[str]) -> str:
    operations = [{"op": "set", "field": field, "value": value}]
    return _post(client, "/v1/tracks/bulk-edit", query="", operations=operations)


def _album_artwork(client: TestClient, work: Path) -> str:
    """Put a small JPEG on the album with most tracks."""
    picture = work / "gate.jpg"
    _ffmpeg(
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=16x16",
        "-frames:v",
        "1",
        str(picture),
    )
    albums = _ok(
        client.get("/v1/albums", params={"sort": "track_count-", "pageSize": 1})
    )
    url = f"/v1/albums/{albums['items'][0]['id']}/artwork"
    files = {"file": ("gate.jpg", picture.read_bytes(), "image/jpeg")}
    token = _ok(client.put(url, files=files))["planToken"]
    data = {"dryRun": "false", "planToken": token}
    return _job(client, client.put(url, files=files, data=data))


def _replace(client: TestClient, track: dict[str, Any], inbox: Path) -> str:
    """Replace the track with a 24-bit 96 kHz FLAC of itself, from the inbox."""
    inbox.mkdir(parents=True, exist_ok=True)
    source = inbox / "gate-replacement.flac"
    _ffmpeg(
        "-y",
        "-i",
        track["path"],
        "-map",
        "0:a",
        "-ar",
        "96000",
        "-sample_fmt",
        "s32",
        "-bits_per_raw_sample",
        "24",
        "-c:a",
        "flac",
        str(source),
    )
    url = f"/v1/tracks/{track['id']}/replace"
    return _post(client, url, sourcePath=str(source), force=True)


def _misfile(app: FastAPI, track: dict[str, Any]) -> None:
    """Change the file's album tag behind the app, then re-read it in the index."""
    media: Any = MediaFile(track["path"])
    media.album = "Gate Album"
    media.save()
    app.state.library.submit(partial(reread_item, item_id=track["id"])).result()


def _relocate(client: TestClient, track_id: int) -> str:
    plan = _ok(client.post("/v1/relocate/plan", json={"ids": [track_id]}))
    body = {"ids": [track_id], "planToken": plan["planToken"]}
    return _job(client, client.post("/v1/relocate/apply", json=body))


def _tracks(client: TestClient) -> list[dict[str, Any]]:
    """Return every indexed track, by path."""
    found: list[dict[str, Any]] = []
    params: dict[str, str | int] = {"pageSize": 500}
    while True:
        page = _ok(client.get("/v1/tracks", params=params))
        found += page["items"]
        if not page.get("nextPageToken"):
            return sorted(found, key=lambda track: track["path"])
        params["pageToken"] = page["nextPageToken"]


def run_mutations(client: TestClient, app: FastAPI, library: Path) -> list[str]:
    """Apply and undo each kind of change; return what undo did not restore.

    The library must be a disposable copy, already scanned.
    """
    settings = get_settings()
    work = settings.work_path / "gate"
    work.mkdir(parents=True, exist_ok=True)
    left: list[str] = []

    def case(name: str, apply: Callable[[], str], *, exact: bool = False) -> None:
        before = capture(library)
        job_id = apply()
        assert differences(before, capture(library), exact=exact), (
            f"{name} changed nothing"
        )
        _undo(client, job_id)
        found = differences(before, capture(library), exact=exact)
        left.extend(f"{name}: {line}" for line in found)

    case("tags", lambda: _bulk_set(client, "grouping", "gate"))
    case("relocate-by-tag", lambda: _bulk_set(client, "genres", ["Gate"]))
    case("album-artwork", lambda: _album_artwork(client, work))
    tracks = _tracks(client)
    long = next((t for t in tracks if (t["length"] or 0) >= 10), None)
    if long is None:
        warnings.warn("trim and replace skipped: no track is 10 s long", stacklevel=2)
    else:
        url = f"/v1/tracks/{long['id']}/trim"
        end = long["length"] - 1
        case(
            "trim",
            lambda: _post(client, url, startSeconds=1, endSeconds=end),
            exact=True,
        )
        case(
            "replace",
            lambda: _replace(client, long, settings.inbox_path),
            exact=True,
        )
    # A track with every tag its path needs.
    complete = next(
        t
        for t in _tracks(client)
        if all(t[name] for name in ("title", "album", "albumartist", "genres"))
    )
    _misfile(app, complete)
    case("relocate", lambda: _relocate(client, complete["id"]))
    return left

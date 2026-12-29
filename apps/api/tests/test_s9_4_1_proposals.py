"""S9.4.1: the proposals route."""

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from apollo_api.index.scan import scan_paths
from tests.test_s8_1_1_inbox import (
    Build,
    _client,  # pyright: ignore[reportPrivateUsage]
    _stage,  # pyright: ignore[reportPrivateUsage]
    _tag,  # pyright: ignore[reportPrivateUsage]
)


def _post(client: TestClient, targets: list[str], **body: Any) -> dict[str, Any]:
    response = client.post("/v1/proposals", json={"targets": targets, **body})
    assert response.status_code == 200, response.text
    return response.json()


def _values(item: dict[str, Any]) -> dict[str, Any]:
    return {f["field"]: f["proposed"] for f in item["fields"]}


def _confidences(item: dict[str, Any]) -> set[str]:
    return {f["confidence"] for f in item["fields"]}


def _sidecar(audio: Path, data: dict[str, Any]) -> None:
    audio.with_suffix(".info.json").write_text(json.dumps(data), encoding="utf-8")


def test_s9_4_1_1_filename(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["01 - A.mp3", "bad.mp3"])
    _tag(inbox / "01 - A.mp3", track=None)
    with _client() as client:
        body = _post(
            client,
            ["inbox:01 - A.mp3", "inbox:bad.mp3"],
            sources=["filename"],
            pattern="<track> - <title>",
        )
    good, bad = body["items"]
    assert body["pattern"] == "<track> - <title>"
    assert good["source"] == "filename"
    assert good["path"] == "01 - A.mp3"
    assert good["error"] is None
    assert _values(good) == {"track": 1, "title": "A"}
    assert _confidences(good) == {"high"}
    assert good["fields"][0]["current"] is None
    assert bad["error"] == "Filename does not contain separator: ' - '"
    assert bad["fields"] == []


def test_s9_4_1_2_suggestions(fixture_library: Build) -> None:
    names = ["Asha - Song.mp3", "Lata - Tune.mp3"]
    _stage(fixture_library, names)
    with _client() as client:
        body = _post(client, [f"inbox:{n}" for n in names], sources=["filename"])
    patterns = body["patterns"]
    assert patterns[0] == {"pattern": "<artist> - <title>", "fits": 2}
    assert patterns[-1] == {"pattern": "<title>", "fits": 2}
    assert all(p["fits"] >= 1 for p in patterns)
    assert body["pattern"] == "<artist> - <title>"
    assert _values(body["items"][0]) == {"artist": "Asha", "title": "Song"}


@pytest.mark.parametrize(
    "pattern", ["plain", "<a><title>", "<title> <title>", "<nope>"]
)
def test_s9_4_1_3_bad_pattern(fixture_library: Build, pattern: str) -> None:
    _stage(fixture_library, ["a.mp3"])
    with _client() as client:
        response = client.post(
            "/v1/proposals",
            json={
                "targets": ["inbox:a.mp3"],
                "sources": ["filename"],
                "pattern": pattern,
            },
        )
    assert response.status_code == 422, response.text
    body = response.json()
    assert body["type"] == "/problems/validation-error"
    assert body["errors"][0]["pointer"] == "/pattern"


def test_s9_4_1_4_infojson(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["s.mp3", "none.mp3"])
    _sidecar(
        inbox / "s.mp3",
        {
            "album": "Film",
            "uploader": "Channel",
            "title": "Video",
            "track": "Song",
            "upload_date": "20190312",
            "genre": "Pop",
            "playlist_index": 4,
            "description": (
                "Singer: Asha\nSinger: Other\nMusic: R D\nLyrics : Gulzar\nTrack: n/a"
            ),
        },
    )
    with _client() as client:
        body = _post(client, ["inbox:s.mp3", "inbox:none.mp3"], sources=["infojson"])
    item, none = body["items"]
    assert _values(item) == {
        "album": "Film",
        "artist": "Asha",
        "title": "Song",
        "year": 2019,
        "genres": ["Pop"],
        "track": 4,
        "composers": ["R D"],
        "lyricists": ["Gulzar"],
    }
    assert _confidences(item) == {"low"}
    assert none["error"] == "No .info.json sidecar found"
    assert body["patterns"] == []
    assert body["pattern"] is None


def test_s9_4_1_5_path(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["j/Rock/A/X/s.mp3", "Rock/A/X/Disc 2/d.mp3"])
    for name in ("j/Rock/A/X/s.mp3", "Rock/A/X/Disc 2/d.mp3"):
        _tag(inbox / name, genres=["Old"], albumartist="O", album="O", title="O")
    root = fixture_library(
        [{"title": "t", "artist": "B", "album": "Y", "genre": "Pop"}]
    )
    _tag(root / "Pop" / "B" / "Y" / "t.mp3", albumartist="O", album="O")
    client = _client()
    with client:
        app: Any = client.app
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        track = client.get("/v1/tracks").json()["items"][0]["id"]
        body = _post(
            client,
            [f"track:{track}", "inbox:j/Rock/A/X/s.mp3", "inbox:Rock/A/X/Disc 2/d.mp3"],
            sources=["path"],
        )
    library, deep, disc = body["items"]
    assert library["path"].endswith("Pop/B/Y/t.mp3")
    assert _values(library) == {"albumartist": "B", "album": "Y"}
    assert _confidences(library) == {"high"}
    expected = {"genres": ["Rock"], "albumartist": "A", "album": "X"}
    assert _values(deep) == {**expected, "title": "s"}
    assert _confidences(deep) == {"low"}
    assert _values(disc) == {**expected, "title": "d", "disc": 2}
    assert _confidences(disc) == {"low"}


def test_s9_4_1_6_targets(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["A - B.mp3"])
    (inbox / "bad.mp3").write_text("this is text")
    root = fixture_library(
        [
            {"title": "t", "artist": "B", "album": "Y", "genre": "Pop"},
            {"title": "gone", "artist": "B", "album": "Y", "genre": "Pop"},
        ]
    )
    client = _client()
    with client:
        app: Any = client.app
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        ids = {
            row["title"]: row["id"] for row in client.get("/v1/tracks").json()["items"]
        }
        (root / "Pop" / "B" / "Y" / "gone.mp3").unlink()
        files = [p for p in [*root.rglob("*"), *inbox.rglob("*")] if p.is_file()]
        before = {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in files}
        body = _post(
            client,
            [
                f"track:{ids['t']}",
                "inbox:A - B.mp3",
                "inbox:missing.mp3",
                "track:999999",
                "inbox:bad.mp3",
                f"track:{ids['gone']}",
                "inbox:A - B.mp3",
            ],
            sources=["filename", "path"],
        )
        response = client.post(
            "/v1/proposals", json={"targets": ["x:1"], "sources": ["path"]}
        )
    errors = {(i["target"], i["source"]): i["error"] for i in body["items"]}
    assert len(body["items"]) == len(errors) == 12
    assert errors[(f"track:{ids['t']}", "path")] is None
    assert errors[("inbox:A - B.mp3", "filename")] is None
    assert errors[("inbox:A - B.mp3", "path")] == (
        "Path is too shallow for the library layout"
    )
    for source in ("filename", "path"):
        assert errors[("inbox:missing.mp3", source)] == "not found"
        assert errors[("track:999999", source)] == "not found"
        assert errors[("inbox:bad.mp3", source)] == "cannot be read"
        assert errors[(f"track:{ids['gone']}", source)] == "cannot be read"
    unknown = next(i for i in body["items"] if i["target"] == "track:999999")
    assert unknown["path"] == ""
    assert response.status_code == 422, response.text
    assert response.json()["errors"][0]["pointer"] == "/targets/0"
    assert {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in files} == before

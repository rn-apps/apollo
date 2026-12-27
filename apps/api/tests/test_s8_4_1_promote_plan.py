"""S8.4.1: the dry run that says where each selected staged file would go."""

import os
import shutil
from pathlib import Path
from typing import Any

from apollo_api.index.scan import scan_paths
from apollo_api.platform.settings import get_settings
from tests.test_s8_1_1_inbox import (
    Build,
    _client,  # pyright: ignore[reportPrivateUsage]
    _stage,  # pyright: ignore[reportPrivateUsage]
    _tag,  # pyright: ignore[reportPrivateUsage]
)


def _complete(path: Path, **overrides: Any) -> None:
    """Add the two required tags the fixture does not write, then any overrides."""
    _tag(path, **{"composers": ["C"], "language": "hin", **overrides})


def _promote(client: Any, paths: list[str]) -> dict[str, Any]:
    response = client.post("/v1/inbox/promote", json={"paths": paths})
    assert response.status_code == 200, response.text
    return response.json()


def _snapshot(root: Path) -> dict[str, bytes | None]:
    return {
        p.relative_to(root).as_posix(): p.read_bytes() if p.is_file() else None
        for p in sorted(root.rglob("*"))
    }


def _reasons(item: dict[str, Any]) -> list[tuple[str, str | None]]:
    return [(r["code"], r["field"]) for r in item["reasons"]]


def test_s8_4_1_1_mixed(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["a.mp3", "b.mp3"])
    _complete(inbox / "a.mp3")
    _complete(inbox / "b.mp3", language=None)
    (inbox / "bad.mp3").write_text("this is text")
    library = get_settings().library_root
    with _client() as client:
        before = _snapshot(inbox), _snapshot(library)
        body = _promote(client, ["a.mp3", "b.mp3", "bad.mp3"])
        assert (_snapshot(inbox), _snapshot(library)) == before
        assert client.get("/v1/tracks").json()["totalSize"] == 0
    assert (body["ready"], body["blocked"]) == (1, 2)
    ready, lacking, bad = body["items"]
    assert ready == {
        "target": "inbox:a.mp3",
        "path": "a.mp3",
        "state": "ready",
        "destination": "Rock/A/X/t0.mp3",
        "reasons": [],
    }
    assert (lacking["state"], lacking["destination"]) == ("blocked", None)
    assert _reasons(lacking) == [("missing-tag", "language")]
    assert lacking["reasons"][0]["message"] == "Language is missing"
    assert (bad["state"], bad["destination"]) == ("blocked", None)
    assert _reasons(bad) == [("unreadable", None)]
    assert bad["reasons"][0]["message"] == "the file cannot be read"


def test_s8_4_1_2_collisions(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["a.mp3", "b.mp3", "c.mp3"])
    _complete(inbox / "a.mp3")
    _complete(inbox / "b.mp3", title="Song")
    _complete(inbox / "c.mp3", title="song")
    existing = get_settings().library_root / "Rock" / "A" / "X" / "t0.mp3"
    existing.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(inbox / "a.mp3", existing)
    with _client() as client:
        (item,) = _promote(client, ["a.mp3"])["items"]
        assert (item["state"], item["destination"]) == ("blocked", "Rock/A/X/t0.mp3")
        assert _reasons(item) == [("destination-exists", None)]
        assert item["reasons"][0]["message"] == (
            "Rock/A/X/t0.mp3 already exists in the library"
        )
        for order, titles in (
            (["b.mp3", "c.mp3"], ["Song", "song"]),
            (["c.mp3", "b.mp3"], ["song", "Song"]),
        ):
            body = _promote(client, order)
            first, second = body["items"]
            assert (body["ready"], body["blocked"]) == (1, 1)
            assert (first["path"], first["state"]) == (order[0], "ready")
            assert (second["path"], second["state"]) == (order[1], "blocked")
            assert second["destination"] == f"Rock/A/X/{titles[1]}.mp3"
            assert _reasons(second) == [("destination-taken", None)]
            assert second["reasons"][0]["message"] == (
                f"another file in this selection goes to Rock/A/X/{titles[1]}.mp3"
            )


def test_s8_4_1_3_sanitised(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["a.mp3"])
    _complete(
        inbox / "a.mp3",
        title="Café: 1/2",
        album="Été / Live",
        artist="AC/DC",
        albumartist="AC/DC",
        disc=2,
    )
    root = get_settings().library_root
    with _client() as client:
        (item,) = _promote(client, ["a.mp3"])["items"]
        copy = root / "incoming" / "a.mp3"
        copy.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(inbox / "a.mp3", copy)
        app: Any = client.app

        def indexed(lib: Any) -> str:
            scan_paths(lib, root)
            (track,) = lib.items()
            return os.fsdecode(track.destination(relative_to_libdir=True))

        expected = app.state.library.submit(indexed).result()
    assert "/Disc 02/" in expected
    assert item["destination"] == expected


def test_s8_4_1_4_token(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["a.mp3"])
    _complete(inbox / "a.mp3")
    with _client() as client:
        first = _promote(client, ["a.mp3"])["planToken"]
        assert _promote(client, ["a.mp3"])["planToken"] == first
        _complete(inbox / "a.mp3", year=1999)
        mtime_ns = (inbox / "a.mp3").stat().st_mtime_ns + 1_000_000_000
        os.utime(inbox / "a.mp3", ns=(mtime_ns, mtime_ns))
        assert _promote(client, ["a.mp3"])["planToken"] != first

"""S8.1.1: the inbox list and probe routes."""

import os
import shutil
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import pytest
from beets.library import Item
from fastapi.testclient import TestClient
from mediafile import MediaFile
from pydantic.alias_generators import to_camel
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.media.fields import register_fields
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

Build = Callable[[Sequence[TrackSpec]], Path]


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


def _tag(path: Path, **tags: Any) -> None:
    register_fields()
    media = MediaFile(str(path))
    for key, value in tags.items():
        setattr(media, key, value)
    media.save()


def _client() -> TestClient:
    return TestClient(create_app(runner=FakeRunner()))


def _list(client: TestClient, **params: Any) -> dict[str, Any]:
    response = client.get("/v1/inbox", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def _paths(body: dict[str, Any]) -> list[str]:
    return [row["path"] for row in body["items"]]


def test_s8_1_1_1_list(fixture_library: Build) -> None:
    names = ["a/1.mp3", "a/2.mp3", "a/3.mp3", "b/4.mp3", "b/5.mp3"]
    inbox = _stage(fixture_library, names)
    (inbox / "a" / "notes.txt").write_text("not audio")
    with _client() as client:
        seen: list[str] = []
        token: str | None = None
        pages = 0
        while True:
            params: dict[str, Any] = {"pageSize": 2}
            if token:
                params["pageToken"] = token
            body = _list(client, **params)
            pages += 1
            assert body["totalSize"] == 5
            seen += _paths(body)
            token = body["nextPageToken"]
            if token is None:
                break
        assert pages == 3
        assert seen == names
        row = _list(client)["items"][0]
        for key in ("title", "artist", "genres", "format", "length", "mtime"):
            assert row[key], key
        assert row["filesize"] > 0
        assert "lyricists" not in row
        assert row["hasArtwork"] is False


def test_s8_1_1_2_unreadable(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["good.mp3"])
    (inbox / "bad.mp3").write_text("this is text")
    with _client() as client:
        bad, good = _list(client)["items"]
    assert bad["name"] == "bad.mp3"
    assert bad["error"]
    assert str(inbox) not in bad["error"]
    assert str(inbox.resolve()) not in bad["error"]
    assert bad["title"] is None
    assert good["error"] is None


def test_s8_1_1_3_query_and_sort(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["a.mp3", "hua main.mp3", "x.mp3", "z.mp3"])
    _tag(inbox / "a.mp3", title="apple")
    _tag(inbox / "hua main.mp3", title="Other")
    _tag(inbox / "x.mp3", title="Main Hua")
    _tag(inbox / "z.mp3", title=None)
    with _client() as client:
        assert _paths(_list(client, q="hua main")) == ["hua main.mp3", "x.mp3"]
        assert _paths(_list(client, q="hua zzz")) == []
        assert _paths(_list(client, sort="title+")) == [
            "a.mp3",
            "x.mp3",
            "hua main.mp3",
            "z.mp3",
        ]
        assert _paths(_list(client, sort="title-")) == [
            "hua main.mp3",
            "x.mp3",
            "a.mp3",
            "z.mp3",
        ]
        for sort in ("nope+", "title"):
            response = client.get("/v1/inbox", params={"sort": sort})
            assert response.status_code == 422
            assert response.json()["type"] == "/problems/validation-error"
        token = _list(client, q="a", pageSize=1)["nextPageToken"]
        response = client.get("/v1/inbox", params={"q": "hua", "pageToken": token})
        assert response.status_code == 400


def test_s8_1_1_4_probe(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["d/one.mp3"])
    _tag(inbox / "d" / "one.mp3", composers=["C One"], year=1999, labels=["L1", "L2"])
    (inbox / "d" / "notes.txt").write_text("not audio")
    outside = get_settings().library_root / "outside.mp3"
    shutil.copy(inbox / "d" / "one.mp3", outside)
    with _client() as client:
        response = client.get("/v1/inbox/probe", params={"path": "d/one.mp3"})
        assert response.status_code == 200, response.text
        body = response.json()
        for field in client.get("/v1/fields").json()["items"]:
            assert to_camel(field["name"]) in body, field["name"]
        assert body["composers"] == ["C One"]
        assert body["year"] == 1999
        assert body["labels"] == ["L1", "L2"]
        escape = "../../library/outside.mp3"
        assert (inbox / escape).is_file()
        for path in ("d/missing.mp3", escape, "d", "d/notes.txt"):
            response = client.get("/v1/inbox/probe", params={"path": path})
            assert response.status_code == 404, path
            assert response.json()["type"] == "/problems/not-found"
            assert path in response.json()["detail"]


def test_s8_1_1_5_cached(
    fixture_library: Build, monkeypatch: pytest.MonkeyPatch
) -> None:
    inbox = _stage(fixture_library, ["a.mp3", "b.mp3", "c.mp3"])
    reads: list[str] = []
    original = Item.from_path

    def counting(path: bytes) -> Item:
        reads.append(Path(os.fsdecode(path)).name)
        return original(path)

    monkeypatch.setattr("apollo_api.workflows.inbox.Item.from_path", counting)
    with _client() as client:
        _list(client)
        assert len(reads) == 3
        reads.clear()
        _list(client)
        assert (
            client.get("/v1/inbox/probe", params={"path": "a.mp3"}).status_code == 200
        )
        assert reads == []
        _tag(inbox / "b.mp3", title="A much longer new title")
        body = _list(client)
        assert reads == ["b.mp3"]
        assert body["items"][1]["title"] == "A much longer new title"
        (inbox / "c.mp3").unlink()
        assert _paths(_list(client)) == ["a.mp3", "b.mp3"]

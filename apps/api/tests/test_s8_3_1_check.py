"""S8.3.1: the check of a staged file's required tags, on the inbox routes."""

from pathlib import Path
from typing import Any

import pytest
from mutagen.id3 import ID3, TXXX

from apollo_api.validation.check import CheckOut, check_tags
from tests.test_s8_1_1_inbox import (
    Build,
    _client,  # pyright: ignore[reportPrivateUsage]
    _list,  # pyright: ignore[reportPrivateUsage]
    _paths,  # pyright: ignore[reportPrivateUsage]
    _stage,  # pyright: ignore[reportPrivateUsage]
    _tag,  # pyright: ignore[reportPrivateUsage]
)

_TAGS = ("title", "album", "albumartist", "artist", "genres", "composers", "language")


def _complete(path: Path, **overrides: Any) -> None:
    """Add the two required tags the fixture does not write, then any overrides."""
    _tag(path, **{"composers": ["C"], "language": "hin", **overrides})


def _probe(client: Any, path: str) -> dict[str, Any]:
    response = client.get("/v1/inbox/probe", params={"path": path})
    assert response.status_code == 200, response.text
    return response.json()


def test_s8_3_1_1_missing(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["a.mp3"])
    _tag(inbox / "a.mp3", composers=["C"], genres=[])
    with _client() as client:
        check = _list(client)["items"][0]["check"]
    assert check["state"] == "needs-tags"
    assert check["missing"] == ["genres", "language"]

    full: dict[str, Any] = dict.fromkeys(_TAGS, "x")
    for blank in (None, "  ", [], [" "]):
        out: CheckOut = check_tags({**full, "album": blank}, [])
        assert (out.state, out.missing) == ("needs-tags", ["album"]), repr(blank)
    assert check_tags({}, []).missing == list(_TAGS)


def test_s8_3_1_2_ready(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["a.mp3"])
    _complete(inbox / "a.mp3")
    with _client() as client:
        check = _list(client)["items"][0]["check"]
        assert check == {"state": "ready", "missing": [], "leftovers": []}
        tags = ID3(inbox / "a.mp3")
        tags.add(TXXX(encoding=3, desc="junk", text=["x"]))
        tags.save(inbox / "a.mp3")
        check = _list(client)["items"][0]["check"]
    assert check == {"state": "ready", "missing": [], "leftovers": ["TXXX:junk"]}


def test_s8_3_1_3_unreadable(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, [])
    inbox.mkdir(parents=True, exist_ok=True)
    (inbox / "bad.mp3").write_text("this is text")
    with _client() as client:
        check = _list(client)["items"][0]["check"]
    assert check == {"state": "unreadable", "missing": [], "leftovers": []}


def test_s8_3_1_4_list(fixture_library: Build, monkeypatch: pytest.MonkeyPatch) -> None:
    inbox = _stage(fixture_library, ["a.mp3", "b.mp3"])
    _complete(inbox / "a.mp3")
    calls: list[object] = []

    def counting(*args: Any) -> CheckOut:
        calls.append(args)
        return check_tags(*args)

    monkeypatch.setattr("apollo_api.workflows.inbox.check_tags", counting)
    with _client() as client:
        for row in _list(client)["items"]:
            assert row["check"] == _probe(client, row["path"])["check"]
        assert len(calls) == 2
        calls.clear()
        _list(client)
        assert calls == []
        _tag(inbox / "b.mp3", title="A much longer new title")
        _list(client)
        assert len(calls) == 1


def test_s8_3_1_5_filter(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["both.mp3", "lang.mp3", "ready.mp3"])
    _complete(inbox / "ready.mp3")
    _complete(inbox / "lang.mp3", language=None)
    _complete(inbox / "both.mp3", language=None, genres=[])
    (inbox / "bad.mp3").write_text("this is text")
    counts = {
        "states": {"ready": 1, "needs-tags": 2, "unreadable": 1},
        "missing": {**dict.fromkeys(_TAGS, 0), "language": 2, "genres": 1},
    }
    cases: list[tuple[dict[str, str], list[str]]] = [
        ({}, ["bad.mp3", "both.mp3", "lang.mp3", "ready.mp3"]),
        ({"state": "needs-tags"}, ["both.mp3", "lang.mp3"]),
        ({"missing": "genres"}, ["both.mp3"]),
        ({"missing": "language", "q": "both"}, ["both.mp3"]),
    ]
    with _client() as client:
        for params, expected in cases:
            body = _list(client, **params)
            assert _paths(body) == expected, params
            assert body["totalSize"] == len(expected), params
            assert {key: body[key] for key in counts} == counts, params
        for params in ({"state": "nope"}, {"sort": "check+"}):
            assert client.get("/v1/inbox", params=params).status_code == 422, params
        token = _list(client, state="needs-tags", pageSize=1)["nextPageToken"]
        body = _list(client, state="needs-tags", pageSize=1, pageToken=token)
        assert _paths(body) == ["lang.mp3"]
        response = client.get("/v1/inbox", params={"pageToken": token})
        assert response.status_code == 400

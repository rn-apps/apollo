"""S8.1.6: field filters on the inbox list."""

from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from tests.conftest import TrackSpec
from tests.test_s8_1_1_inbox import _client, _list, _paths, _stage, _tag

Build = Callable[[Sequence[TrackSpec]], Path]


def _found(client: TestClient, q: str, **params: Any) -> list[str]:
    return sorted(_paths(_list(client, q=q, **params)))


def test_s8_1_6_1_fields(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["a.mp3", "b.mp3", "c.mp3"])
    _tag(
        inbox / "a.mp3",
        title="Blue Train",
        artist="John Coltrane",
        album="Sessions",
        albumartist="The Quintet",
        genres=["Bop", "Acid Jazz"],
    )
    _tag(inbox / "b.mp3", title="it's two words", artist="Ann", genres=["Rock"])
    _tag(inbox / "c.mp3", title="Blue Moon", artist="Bob", genres=["Rock"])

    with _client() as client:
        assert _found(client, "genres:'jazz'") == ["a.mp3"]
        assert _found(client, "title:TRAIN") == ["a.mp3"]
        assert _found(client, "artist:coltr") == ["a.mp3"]
        assert _found(client, "album:sess") == ["a.mp3"]
        assert _found(client, "albumartist:QUINT") == ["a.mp3"]
        assert _found(client, "title:blue artist:bob") == ["c.mp3"]
        assert _found(client, 'title:"it\'s"') == ["b.mp3"]
        assert _found(client, "title:'two words'") == ["b.mp3"]


def test_s8_1_6_2_year(fixture_library: Build) -> None:
    names = ["1969.mp3", "1971.mp3", "1979.mp3", "1980.mp3", "none.mp3"]
    inbox = _stage(fixture_library, names)
    for name in names[:-1]:
        _tag(inbox / name, year=int(name[:4]))

    with _client() as client:
        assert _found(client, "year:1971") == ["1971.mp3"]
        assert _found(client, "year:1970..1979") == ["1971.mp3", "1979.mp3"]
        assert _found(client, "year:..1969") == ["1969.mp3"]
        assert _found(client, "year:1980..") == ["1980.mp3"]
        assert _found(client, "year:abc") == []


def test_s8_1_6_3_words(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["a.mp3", "b.mp3"])
    _tag(inbox / "a.mp3", title="foo:bar")
    _tag(inbox / "b.mp3", title="Other", genres=["Jazz"])

    with _client() as client:
        assert _found(client, "other genres:jazz") == ["b.mp3"]
        assert _found(
            client, "genres:jazz", state="needs-tags", missing="composers"
        ) == ["b.mp3"]
        assert _found(client, "foo:bar") == ["a.mp3"]
        assert _found(client, "foo:bar genres:rock") == ["a.mp3"]


def test_s8_1_6_4_apostrophe(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, ["a.mp3", "b.mp3"])
    _tag(inbox / "a.mp3", title="Don't Stop")

    with _client() as client:
        assert _found(client, "don't") == ["a.mp3"]
        assert _found(client, "don't genres:'Rock'") == ["a.mp3"]
        assert _found(client, "title:'open") == []

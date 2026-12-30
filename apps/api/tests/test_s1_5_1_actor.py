"""S1.5.1: library actor."""

from __future__ import annotations

import asyncio
import threading
from collections.abc import Callable, Iterator, Sequence
from pathlib import Path
from typing import Any

import pytest
from beets.library import Album, Item, Library
from fastapi.testclient import TestClient
from pydantic import BaseModel
from rn_forge.commons import AppException, ThreadActor

from apollo_api.app import create_app
from apollo_api.index.actor import LibraryActor, open_library_actor
from apollo_api.index.reads import all_tracks, count_items, get_track
from apollo_api.index.scan import scan_paths
from apollo_api.platform.runtime import prepare
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

_TRACKS: Sequence[TrackSpec] = (
    {"title": "One", "artist": "A", "album": "X", "genre": "Rock", "track": 1},
    {"title": "Two", "artist": "A", "album": "X", "genre": "Rock", "track": 2},
    {
        "title": "Three",
        "artist": "A",
        "album": "X",
        "genre": "Rock",
        "track": 3,
        "ext": "flac",
    },
)


@pytest.fixture
def actor() -> Iterator[LibraryActor]:
    settings = get_settings()
    prepare(settings)
    library_actor = open_library_actor(settings)
    try:
        yield library_actor
    finally:
        library_actor.close()


def _contains_beets(value: Any) -> bool:
    if isinstance(value, Item | Album):
        return True
    if isinstance(value, BaseModel):
        return _contains_beets(value.model_dump())
    if isinstance(value, dict):
        return any(_contains_beets(v) for v in value.values())
    if isinstance(value, list | tuple):
        return any(_contains_beets(v) for v in value)
    return False


def test_s1_5_1_1_single_thread(actor: LibraryActor) -> None:
    async def run() -> list[int]:
        return list(
            await asyncio.gather(
                *(actor.run(lambda _lib: threading.get_ident()) for _ in range(50))
            )
        )

    idents = asyncio.run(run())
    assert len(set(idents)) == 1
    assert idents[0] != threading.get_ident()


def test_s1_5_1_2_scan_fixture_library(
    actor: LibraryActor,
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)

    async def run() -> tuple[int, int, int]:
        first = await actor.run(lambda lib: scan_paths(lib, root))
        count = await actor.run(count_items)
        second = await actor.run(lambda lib: scan_paths(lib, root))
        return first, count, second

    assert asyncio.run(run()) == (3, 3, 0)


def test_s1_5_1_3_no_beets_objects_escape(
    actor: LibraryActor,
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)

    async def run() -> list[Any]:
        await actor.run(lambda lib: scan_paths(lib, root))
        tracks = await actor.run(all_tracks)
        return [
            await actor.run(count_items),
            await actor.run(lambda lib: get_track(lib, tracks[0].id)),
            await actor.run(lambda lib: get_track(lib, 99999)),
            tracks,
        ]

    results = asyncio.run(run())
    assert results[2] is None
    assert len(results[3]) == 3
    assert not _contains_beets(results)


def test_s1_5_1_4_lifespan_owns_actor() -> None:
    with TestClient(create_app()) as c:
        library = c.app.state.library
        assert isinstance(library, ThreadActor)
    with pytest.raises(AppException):
        asyncio.run(library.run(lambda _lib: 1))


def test_s1_5_1_4_indexed_paths_absolute(
    actor: LibraryActor,
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_TRACKS)
    actor.submit(lambda lib: scan_paths(lib, root)).result()

    def stored(lib: Library) -> list[str]:
        with lib.transaction() as tx:
            return [
                bytes(row[0]).decode() for row in tx.query("SELECT path FROM items")
            ]

    paths = [Path(track.path) for track in actor.submit(all_tracks).result()]
    assert len(paths) == len(_TRACKS)
    assert all(path.is_file() and path.is_relative_to(root) for path in paths)
    # beets stores a path under its music directory relative to it.
    assert not any(Path(path).is_absolute() for path in actor.submit(stored).result())

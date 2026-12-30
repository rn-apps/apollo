"""S1.15.3: a scan names the files it could not read."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable, Iterator, Sequence
from pathlib import Path
from typing import Any, cast

import pytest
from rn_forge.sqlalchemy.jobs import JobContext

from apollo_api.index.actor import LibraryActor, open_library_actor
from apollo_api.jobs.library import scan
from apollo_api.platform.runtime import prepare
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

_TRACKS: Sequence[TrackSpec] = (
    {"title": "t1", "artist": "A", "album": "X", "genre": "Rock", "track": 1},
    {"title": "t2", "artist": "A", "album": "X", "genre": "Rock", "track": 2},
)


class _FakeContext:
    payload: dict[str, Any] = {}  # noqa: RUF012

    def __init__(self, actor: LibraryActor) -> None:
        self.resources = {"library": actor}

    async def progress(self, done: int, total: int, note: str | None = None) -> None:
        return None

    async def checkpoint(self) -> None:
        return None


def _scan(actor: LibraryActor) -> dict[str, int]:
    return asyncio.run(scan(cast(JobContext, _FakeContext(actor))))


@pytest.fixture
def bad_file(fixture_library: Callable[[Sequence[TrackSpec]], Path]) -> Path:
    root = fixture_library(_TRACKS)
    path = next(root.rglob("*.mp3")).parent / "bad.mp3"
    path.write_bytes(b"not audio")
    return path


@pytest.fixture
def actor(bad_file: Path) -> Iterator[LibraryActor]:
    settings = get_settings()
    prepare(settings)
    library = open_library_actor(settings)
    yield library
    library.close()


def _records(caplog: pytest.LogCaptureFixture, level: int) -> list[str]:
    return [
        record.getMessage()
        for record in caplog.records
        if record.name == "apollo.scan" and record.levelno == level
    ]


def test_s1_15_3_1_unreadable_file_logged(
    actor: LibraryActor, bad_file: Path, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="apollo.scan")
    assert _scan(actor) == {"added": 3}
    [warning] = _records(caplog, logging.WARNING)
    assert str(bad_file) in warning
    assert "can't sync to MPEG frame" in warning


def test_s1_15_3_2_scan_summary(
    actor: LibraryActor, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="apollo.scan")
    _scan(actor)
    [first] = _records(caplog, logging.INFO)
    assert "found=3" in first
    assert "added=3" in first
    assert "unreadable=1" in first
    caplog.clear()
    _scan(actor)
    [second] = _records(caplog, logging.INFO)
    assert "found=3" in second
    assert "added=0" in second
    assert "unreadable=0" in second

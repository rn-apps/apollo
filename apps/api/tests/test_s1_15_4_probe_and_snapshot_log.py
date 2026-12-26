"""S1.15.4: tool probe and snapshot rebuild logging."""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Iterator

import pytest
from rn_forge.commons import ThreadActor
from rn_forge.commons.runtime.commands import CommandResult
from rn_forge.commons.testing import FakeRunner

from apollo_api.index.snapshot import Snapshot
from apollo_api.media.tools import PROBES, probe_tools

ICLOUD = ("defaults", "read", "com.apple.Music", "iCloudLibraryEnabled")


@pytest.fixture
def actor() -> Iterator[ThreadActor[object]]:
    thread_actor = ThreadActor(object, name="test")
    yield thread_actor
    thread_actor.close()


def _runner(*working: str, icloud: str | None = None) -> FakeRunner:
    scripts = {PROBES[name]: CommandResult(0, "1.0\n") for name in working}
    if icloud is not None:
        scripts[ICLOUD] = CommandResult(0, icloud)
    return FakeRunner(scripts, tools=working)


def _records(caplog: pytest.LogCaptureFixture, name: str, level: int) -> list[str]:
    return [
        record.getMessage()
        for record in caplog.records
        if record.name == name and record.levelno == level
    ]


def test_s1_15_4_1_missing_tool_logged(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO, logger="apollo.tools")
    probe_tools(_runner("ffmpeg", "ffprobe", "osascript"))
    [warning] = _records(caplog, "apollo.tools", logging.WARNING)
    assert "yt-dlp" in warning


def test_s1_15_4_2_failing_tool_logged(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO, logger="apollo.tools")
    runner = _runner(*PROBES)
    runner.scripts[PROBES["ffmpeg"]] = CommandResult(
        134, "", "dyld: x\nLibrary not loaded\n"
    )
    probe_tools(runner)
    [warning] = _records(caplog, "apollo.tools", logging.WARNING)
    assert "ffmpeg" in warning
    assert "134" in warning
    assert "Library not loaded" in warning
    assert "dyld" not in warning


def test_s1_15_4_3_probe_summary(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO, logger="apollo.tools")
    probe_tools(_runner("ffmpeg", "ffprobe"))
    [info] = _records(caplog, "apollo.tools", logging.INFO)
    assert "found=ffmpeg, ffprobe" in info
    assert "off=download, music_app" in info
    assert "icloud_sync=unknown" in info
    for warning in _records(caplog, "apollo.tools", logging.WARNING):
        assert "icloud" not in warning.lower()
        assert "defaults" not in warning

    caplog.clear()
    probe_tools(_runner(*PROBES, icloud="0\n"))
    [info] = _records(caplog, "apollo.tools", logging.INFO)
    assert "off=none" in info
    assert "icloud_sync=off" in info


def test_s1_15_4_4_rebuild_timed(
    actor: ThreadActor[object], caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG, logger="apollo.snapshot")

    def build(_resource: object) -> int:
        time.sleep(0.05)
        return 1

    snapshot: Snapshot[int] = Snapshot(build, name="t")

    def debug() -> list[str]:
        return _records(caplog, "apollo.snapshot", logging.DEBUG)

    async def run() -> None:
        await asyncio.gather(*(snapshot.get(actor) for _ in range(10)))
        [first] = debug()
        assert "name=t" in first
        assert float(first.rsplit("seconds=", 1)[1]) >= 0.05
        await snapshot.get(actor)
        assert len(debug()) == 1
        snapshot.invalidate()
        await snapshot.get(actor)
        assert len(debug()) == 2

    asyncio.run(run())

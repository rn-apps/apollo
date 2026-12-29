"""Trim a track or a staged file to a start and an end (F10.1)."""

from __future__ import annotations

import asyncio
import time
from pathlib import Path

from rn_forge.commons.runtime.commands import CommandRunner
from rn_forge.web import WireModel

from apollo_api.index.actor import LibraryActor
from apollo_api.media.ffmpeg import AudioError, AudioProbe, cut_audio, probe_audio
from apollo_api.media.tags import copy_tags
from apollo_api.platform.errors import TrimRangeError, TrimResultTooShortError
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.plans import PlanItemOut
from apollo_api.workflows.replacement import install


class TrimIn(WireModel):
    """The part of a file to keep, to preview or apply."""

    start_seconds: float = 0
    end_seconds: float | None = None
    dry_run: bool = True
    plan_token: str | None = None


class InboxTrimIn(TrimIn):
    """A trim of the staged file at `path`."""

    path: str


def bounds(start: float, end: float | None, duration: float) -> tuple[float, float]:
    """Return the range to keep, or raise when it is invalid or too short."""
    if end is None:
        end = duration
    if end > duration + 0.5 or start < 0 or start >= min(end, duration):
        raise TrimRangeError("the trim range is invalid")
    end = min(end, duration)
    if end - start < 5:
        raise TrimResultTooShortError("at least 5 seconds must remain")
    return start, end


def _clock(seconds: float) -> str:
    """Format seconds as `m:ss.ss`."""
    minutes, hundredths = divmod(round(seconds * 100), 6000)
    return f"{minutes}:{hundredths / 100:05.2f}"


def trim_item(
    item_id: int, path: str, current: AudioProbe, start: float, end: float
) -> PlanItemOut | None:
    """Describe the trim, or `None` when it keeps the whole file."""
    if start == 0 and end == current.duration:
        return None
    return PlanItemOut(
        id=item_id,
        path=path,
        before={
            "length": _clock(current.duration),
            "start": _clock(0),
            "end": _clock(current.duration),
        },
        after={
            "length": _clock(end - start),
            "start": _clock(start),
            "end": _clock(end),
        },
    )


async def apply_trim(
    batch: AuditBatch,
    current: Path,
    *,
    start: float,
    end: float,
    work: Path,
    item_id: int | None,
    root: Path,
    trash: Path,
    library: LibraryActor,
    runner: CommandRunner,
) -> str | None:
    """Cut `current` in `work` and install the result; return why it failed."""
    prepared = work / f"prepared{current.suffix.lower()}"
    try:
        await asyncio.to_thread(
            cut_audio, current, prepared, start=start, end=end, runner=runner
        )
        result = await asyncio.to_thread(probe_audio, prepared, runner)
    except AudioError as exc:
        return str(exc)
    if abs(result.duration - (end - start)) > 2:
        return "trim output duration differs from requested duration"
    await asyncio.to_thread(copy_tags, current, prepared)
    return await install(
        batch,
        prepared,
        current,
        current,
        item_id=item_id,
        root=root,
        trash=trash,
        library=library,
        stamp={"apollo_trimmed_at": int(time.time())},
    )

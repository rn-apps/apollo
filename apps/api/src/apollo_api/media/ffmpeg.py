"""Probe and cut audio with ffprobe and ffmpeg."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

from rn_forge.commons.fs.documents import JsonUtils
from rn_forge.commons.runtime.commands import CommandResult, CommandRunner


class AudioError(Exception):
    """ffmpeg or ffprobe could not do what was asked."""


@dataclass(frozen=True, slots=True)
class AudioProbe:
    """The first audio stream of a file."""

    duration: float
    codec: str
    bitrate: int  # bits per second, 0 unknown
    samplerate: int
    bitdepth: int  # 0 unknown (lossy)
    channels: int

    @property
    def lossless(self) -> bool:
        """Whether the codec keeps every sample."""
        return self.codec in {"flac", "alac"} or self.codec.startswith("pcm_")


def _failure(result: CommandResult, fallback: str) -> AudioError:
    """Return the error naming the last stderr line, else `fallback`."""
    lines = [s for line in result.stderr.splitlines() if (s := line.strip())]
    return AudioError(lines[-1] if lines else fallback)


def _number(value: Any) -> int:
    """Read one of ffprobe's numbers, 0 when it is absent or not a number."""
    try:
        return int(value)
    except TypeError, ValueError:
        return 0


def probe_audio(path: Path, runner: CommandRunner) -> AudioProbe:
    """Read a file's first audio stream; blocks."""
    result = runner.run(
        (
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "format=duration,bit_rate:stream=codec_name,sample_rate,bits_per_raw_sample,bit_rate,channels",
            "-of",
            "json",
            str(path),
        )
    )
    if not result.ok:
        raise _failure(result, "ffprobe failed")
    try:
        data: dict[str, Any] = JsonUtils.load(result.stdout)
        stream: dict[str, Any] = data["streams"][0]
        container: dict[str, Any] = data["format"]
        duration = float(container["duration"])
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise _failure(result, "no audio stream or duration") from exc
    return AudioProbe(
        duration=duration,
        codec=str(stream.get("codec_name", "")),
        bitrate=_number(stream.get("bit_rate")) or _number(container.get("bit_rate")),
        samplerate=_number(stream.get("sample_rate")),
        bitdepth=_number(stream.get("bits_per_raw_sample")),
        channels=_number(stream.get("channels")),
    )


def cut_audio(
    source: Path,
    destination: Path,
    *,
    start: float,
    end: float,
    runner: CommandRunner,
) -> None:
    """Copy `source` from `start` to `end` seconds into `destination`; blocks."""
    argv = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-ss",
        f"{start:.3f}",
        "-to",
        f"{end:.3f}",
        "-i",
        str(source),
        "-map",
        "0",
        "-c",
        "copy",
    ]
    if destination.suffix.lower() == ".flac":
        # A copied FLAC keeps the old length in its header.
        argv += ["-c:a", "flac"]
    result = runner.run([*argv, str(destination)])
    if not result.ok:
        raise _failure(result, "ffmpeg failed")

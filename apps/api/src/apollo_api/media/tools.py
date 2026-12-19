"""The external tool probe and the capabilities it implies (F1.7)."""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Final

from rn_forge.commons.runtime.commands import CommandRunner

PROBES: Final[Mapping[str, tuple[str, ...]]] = {
    "ffmpeg": ("ffmpeg", "-version"),
    "ffprobe": ("ffprobe", "-version"),
    "yt-dlp": ("yt-dlp", "--version"),
    "osascript": ("osascript", "-e", 'return "available"'),
}

_ICLOUD: Final = ("defaults", "read", "com.apple.Music", "iCloudLibraryEnabled")
_FFMPEG_REASON: Final = "ffmpeg and ffprobe are required"
_ICLOUD_REASON: Final = "iCloud Sync Library is active"


@dataclass(frozen=True)
class ToolInfo:
    """Whether one external tool runs, and its version when it prints one."""

    available: bool
    version: str | None


@dataclass(frozen=True)
class Capability:
    """Whether one operation can run, and why not when it cannot."""

    available: bool
    reason: str | None


@dataclass(frozen=True)
class ToolReport:
    """The probed tools, the iCloud state (`None` when unknown) and the capabilities."""

    tools: Mapping[str, ToolInfo]
    icloud_sync: bool | None
    capabilities: Mapping[str, Capability]


def _version(name: str, stdout: str) -> str | None:
    """Pick the version out of the first line of a tool's output."""
    if name == "osascript":
        return None
    lines = stdout.splitlines()
    line = lines[0] if lines else ""
    found = re.search(r"version\s+(\S+)", line)
    if found:
        return found.group(1)
    token = line.split()[0] if line.split() else ""
    return token if token[:1].isdigit() else None


def _probe(runner: CommandRunner, name: str, argv: tuple[str, ...]) -> ToolInfo:
    if not runner.which(name):
        return ToolInfo(False, None)
    result = runner.run(argv)
    if not result.ok:
        return ToolInfo(False, None)
    return ToolInfo(True, _version(name, result.stdout))


def _need(ok: bool, reason: str) -> Capability:
    return Capability(ok, None if ok else reason)


def capabilities_for(
    tools: Mapping[str, ToolInfo], icloud_sync: bool | None
) -> dict[str, Capability]:
    """Derive each operation's capability from the tools and the iCloud state."""
    ffmpeg = tools["ffmpeg"].available and tools["ffprobe"].available
    mutable = icloud_sync is not True
    return {
        "trim": _need(ffmpeg, _FFMPEG_REASON),
        "replace": _need(ffmpeg, _FFMPEG_REASON),
        "download": _need(tools["yt-dlp"].available, "yt-dlp is unavailable"),
        "music_app": _need(tools["osascript"].available, "osascript is unavailable"),
        "artwork_url": _need(mutable, _ICLOUD_REASON),
        "library_mutation": _need(mutable, _ICLOUD_REASON),
    }


def probe_tools(runner: CommandRunner) -> ToolReport:
    """Probe every external tool and the iCloud Sync Library setting."""
    tools = {name: _probe(runner, name, argv) for name, argv in PROBES.items()}
    result = runner.run(_ICLOUD)
    icloud = (
        result.stdout.strip().lower() in {"1", "true", "yes"} if result.ok else None
    )
    return ToolReport(tools, icloud, capabilities_for(tools, icloud))

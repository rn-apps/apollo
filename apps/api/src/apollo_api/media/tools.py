"""The external tool probe and the capabilities it implies (F1.7)."""

from __future__ import annotations

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Final, Literal

from rn_forge.commons import AppLogger
from rn_forge.commons.runtime.commands import CommandRunner

from apollo_api.platform.runtime import beets_config
from apollo_api.platform.settings import get_settings

PROBES: Final[Mapping[str, tuple[str, ...]]] = {
    "ffmpeg": ("ffmpeg", "-version"),
    "ffprobe": ("ffprobe", "-version"),
    "yt-dlp": ("yt-dlp", "--version"),
    "osascript": ("osascript", "-e", 'return "available"'),
}

_ICLOUD: Final = ("defaults", "read", "com.apple.Music", "iCloudLibraryEnabled")
_FFMPEG_REASON: Final = "ffmpeg and ffprobe are required"
_ICLOUD_REASON: Final = "iCloud Sync Library is active"
_LOG = AppLogger.get_logger("apollo.tools")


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


Health = Literal["ok", "degraded", "error"]


@dataclass(frozen=True)
class Checks:
    """The library checks and when they were taken."""

    id3v24_enforced: bool
    library_root_writable: bool
    icloud_sync_library: bool | None
    detected_at: datetime


@dataclass(frozen=True)
class ToolReport:
    """The probed tools, the iCloud state (`None` when unknown) and the capabilities."""

    tools: Mapping[str, ToolInfo]
    icloud_sync: bool | None
    capabilities: Mapping[str, Capability]
    checks: Checks


def health_for(report: ToolReport) -> Health:
    """Reduce the checks and tools to one verdict."""
    checks = report.checks
    if not checks.id3v24_enforced or not checks.library_root_writable:
        return "error"
    if (
        not all(t.available for t in report.tools.values())
        or checks.icloud_sync_library is True
    ):
        return "degraded"
    return "ok"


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
        _LOG.warning("tool missing | tool={}", name)
        return ToolInfo(False, None)
    result = runner.run(argv)
    if not result.ok:
        lines = [s for line in result.stderr.splitlines() if (s := line.strip())]
        _LOG.warning(
            "tool failed | tool={} | exit={} | stderr={}",
            name,
            result.returncode,
            lines[-1] if lines else "",
        )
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
        "download": _need(
            tools["yt-dlp"].available and ffmpeg,
            _FFMPEG_REASON if tools["yt-dlp"].available else "yt-dlp is unavailable",
        ),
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
    settings = get_settings()
    checks = Checks(
        id3v24_enforced=beets_config(settings)["id3v23"] is False,
        library_root_writable=os.access(
            settings.library_root.expanduser().resolve(), os.W_OK
        ),
        icloud_sync_library=icloud,
        detected_at=datetime.now(UTC),
    )
    capabilities = capabilities_for(tools, icloud)
    _LOG.info(
        "tools probed | found={} | off={} | icloud_sync={}",
        ", ".join(n for n, tool in tools.items() if tool.available) or "none",
        ", ".join(n for n, c in capabilities.items() if not c.available) or "none",
        "unknown" if icloud is None else "on" if icloud else "off",
    )
    return ToolReport(tools, icloud, capabilities, checks)

"""Download one URL's audio with the yt-dlp program."""

from __future__ import annotations

import asyncio
import contextlib
import os
import re
import signal
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final, cast

from rn_forge.commons.fs.documents import JsonUtils

type Spawn = Callable[..., Awaitable[asyncio.subprocess.Process]]

_PERCENT: Final = re.compile(r"apollo-progress\s+(\d+(?:\.\d+)?)%")
_FILE: Final = "apollo-file "
_ERROR: Final = "ERROR:"


class YtDlpError(Exception):
    """yt-dlp did not produce what was asked of it."""


@dataclass(frozen=True)
class Entry:
    """One video of a playlist."""

    url: str
    title: str


@dataclass(frozen=True)
class Listing:
    """What a URL holds; `entries` is `None` when it is not a playlist."""

    title: str | None
    entries: list[Entry] | None


def _stop(process: asyncio.subprocess.Process) -> None:
    """Terminate the process group, so that yt-dlp's ffmpeg child dies too."""
    pid: int | None = getattr(process, "pid", None)
    if pid is None:
        process.terminate()
        return
    with contextlib.suppress(ProcessLookupError):
        os.killpg(pid, signal.SIGTERM)


def _message(errors: bytes) -> str:
    """Return the last error yt-dlp printed."""
    lines = errors.decode("utf-8", errors="replace").splitlines()
    found = [line for line in lines if line.startswith(_ERROR)]
    return (found[-1].removeprefix(_ERROR).strip() if found else "") or "yt-dlp failed"


def _listing(found: dict[str, Any]) -> Listing:
    """Read the flat listing's JSON."""
    if "entries" not in found:
        return Listing(None, None)
    entries: list[Entry] = []
    for item in cast(list[dict[str, Any] | None], found["entries"]):
        if item is None:
            continue
        url = str(item.get("webpage_url") or item.get("url") or "")
        if url.startswith(("http://", "https://")):
            entries.append(Entry(url, str(item.get("title") or "Untitled")))
    return Listing(found.get("title"), entries)


class YtDlp:
    """Runs yt-dlp as a subprocess, never through a shell."""

    def __init__(self, spawn: Spawn = asyncio.create_subprocess_exec) -> None:
        """Keep the function that starts the process."""
        self._spawn = spawn

    async def listing(self, url: str) -> Listing:
        """List the entries of `url` without downloading anything."""
        process = await self._spawn(
            "yt-dlp",
            "--ignore-config",
            "--no-warnings",
            "--flat-playlist",
            "--dump-single-json",
            "--",
            url,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            start_new_session=True,
        )
        try:
            # The JSON is one line, longer than a stream reader's line limit.
            output, errors = await process.communicate()
        finally:
            if process.returncode is None:
                _stop(process)
                await process.wait()
        if process.returncode != 0:
            raise YtDlpError(_message(errors or b""))
        try:
            found: object = JsonUtils.load(output.decode("utf-8", errors="replace"))
        except ValueError as exc:
            raise YtDlpError("yt-dlp failed") from exc
        if not isinstance(found, dict):
            raise YtDlpError("yt-dlp failed")
        return _listing(cast(dict[str, Any], found))

    async def download(
        self,
        url: str,
        folder: Path,
        *,
        on_percent: Callable[[int], Awaitable[None]],
        audio_format: str = "mp3",
    ) -> Path:
        """Download `url` into `folder` as `audio_format` and return the file's path."""
        # stderr is merged: yt-dlp prints progress there when `--print` is used.
        process = await self._spawn(
            "yt-dlp",
            "--ignore-config",
            "--no-playlist",
            "--no-warnings",
            "--newline",
            "--progress",
            "--no-simulate",
            "--progress-template",
            "download:apollo-progress %(progress._percent_str)s",
            "--print",
            "after_move:apollo-file %(filepath)s",
            "-f",
            "bestaudio/best",
            "-x",
            "--audio-format",
            audio_format,
            "--audio-quality",
            "0",
            "--embed-metadata",
            "--write-info-json",
            "--paths",
            str(folder),
            "-o",
            "%(uploader)s - %(title)s.%(ext)s",
            "--",
            url,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            start_new_session=True,
        )
        path: str | None = None
        error = ""
        percent: int | None = None
        try:
            assert process.stdout is not None
            async for raw in process.stdout:
                line = raw.decode("utf-8", errors="replace").rstrip("\r\n")
                if found := _PERCENT.search(line):
                    value = int(float(found.group(1)))
                    if value != percent:
                        percent = value
                        await on_percent(value)
                elif line.startswith(_FILE):
                    path = line.removeprefix(_FILE)
                elif line.startswith(_ERROR):
                    error = line.removeprefix(_ERROR).strip()
            await process.wait()
        finally:
            if process.returncode is None:
                _stop(process)
                await process.wait()
        if process.returncode != 0 or path is None:
            raise YtDlpError(error or "yt-dlp failed")
        return Path(path)

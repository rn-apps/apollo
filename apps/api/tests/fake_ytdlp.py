"""A stand-in for the yt-dlp subprocess, used as `create_app`'s `spawn`."""

from __future__ import annotations

import asyncio
import json
import shutil
from collections.abc import AsyncIterator, Mapping
from pathlib import Path
from typing import Any, Literal

Behaviour = Literal["succeed", "fail", "hang"]


class _Stdout:
    def __init__(self, lines: list[str], release: asyncio.Event | None) -> None:
        self._lines = [f"{line}\n".encode() for line in lines]
        self._release = release

    async def readline(self) -> bytes:
        if self._lines:
            return self._lines.pop(0)
        if self._release is not None:
            await self._release.wait()
        return b""

    async def __aiter__(self) -> AsyncIterator[bytes]:
        while line := await self.readline():
            yield line


class FakeProcess:
    """The part of `asyncio.subprocess.Process` the downloader may use."""

    def __init__(self, lines: list[str], code: int, *, hang: bool = False) -> None:
        self._release = asyncio.Event() if hang else None
        self._code = code
        self.stdout = _Stdout(lines, self._release)
        self.returncode: int | None = None
        self.terminated = False

    async def wait(self) -> int:
        if self.returncode is None:
            if self._release is not None:
                await self._release.wait()
            self.returncode = self._code
        return self.returncode

    def terminate(self) -> None:
        self.terminated = True
        self._code = -15
        if self._release is not None:
            self._release.set()

    def kill(self) -> None:
        self.terminate()

    async def communicate(self) -> tuple[bytes, None]:
        output = b"".join([line async for line in self.stdout])
        await self.wait()
        return output, None


class FakeYtDlp:
    """Records each argv and behaves per URL; a URL not named succeeds.

    A listing call answers from `playlists`; a URL not in it is a single video.
    """

    def __init__(
        self,
        audio_fixtures: Path,
        behaviours: Mapping[str, Behaviour] | None = None,
        *,
        source: Path | None = None,
        playlists: Mapping[str, list[dict[str, Any]]] | None = None,
    ) -> None:
        self._audio = source or audio_fixtures / "base.mp3"
        self._behaviours = dict(behaviours or {})
        self._playlists = dict(playlists or {})
        self.calls: list[list[str]] = []
        self.processes: list[FakeProcess] = []

    async def __call__(self, *argv: str, **_: Any) -> FakeProcess:
        self.calls.append(list(argv))
        url = argv[-1]
        if "--dump-single-json" in argv:
            # Listings are not in `processes`, which holds the downloads.
            found: dict[str, Any] = {"title": "x"}
            if url in self._playlists:
                found["entries"] = self._playlists[url]
            return FakeProcess([json.dumps(found)], 0)
        folder = Path(argv[argv.index("--paths") + 1])
        process = self._process(url, folder)
        self.processes.append(process)
        return process

    def _process(self, url: str, folder: Path) -> FakeProcess:
        name = url.rstrip("/").rsplit("/", 1)[-1]
        behaviour = self._behaviours.get(url, "succeed")
        stem = f"Uploader - {name}"
        if behaviour == "succeed":
            path = folder / f"{stem}{self._audio.suffix}"
            shutil.copyfile(self._audio, path)
            info = {"title": name, "uploader": "Uploader", "webpage_url": url}
            (folder / f"{stem}.info.json").write_text(json.dumps(info), "utf-8")
            lines = [
                "apollo-progress  50.0%",
                "apollo-progress 100%",
                f"apollo-file {path}",
            ]
            return FakeProcess(lines, 0)
        (folder / f"{stem}.webm.part").write_bytes(b"partial")
        if behaviour == "fail":
            return FakeProcess(["ERROR: boom"], 1)
        return FakeProcess(["apollo-progress  10.0%"], 0, hang=True)

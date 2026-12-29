"""Real ffmpeg behind a scripted runner, and audio long enough to trim."""

from collections.abc import Sequence
from pathlib import Path
from typing import Any

from mediafile import MediaFile
from rn_forge.commons import Process
from rn_forge.commons.runtime.commands import (
    CommandResult,
    SubprocessRunner,
)
from rn_forge.commons.testing import FakeRunner

from apollo_api.media.fields import register_fields
from apollo_api.media.tools import PROBES
from tests.conftest import _CODECS  # pyright: ignore[reportPrivateUsage]

ICLOUD = ("defaults", "read", "com.apple.Music", "iCloudLibraryEnabled")


class AudioRunner(FakeRunner):
    """Scripted probes and iCloud; every other ffmpeg or ffprobe call is real."""

    def __init__(self, *, missing: tuple[str, ...] = (), icloud: str = "0\n") -> None:
        results = {
            argv: CommandResult(0, f"{name} version 1.0")
            for name, argv in PROBES.items()
        }
        results[ICLOUD] = CommandResult(0, icloud)
        super().__init__(results, tools=[n for n in PROBES if n not in missing])

    def run(self, args: Sequence[str], *, cwd: Path | None = None) -> CommandResult:
        argv = tuple(args)
        if argv[0] in {"ffmpeg", "ffprobe"} and argv[1] != "-version":
            self.calls.append(argv)
            return SubprocessRunner().run(argv, cwd=cwd)
        return super().run(args, cwd=cwd)


def long_audio(path: Path, seconds: int = 12, **tags: Any) -> None:
    """Write a sine tone to `path` by its suffix, then set `tags` on it."""
    Process.execute(
        "long-audio",
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"sine=frequency=440:duration={seconds}",
        *_CODECS[f"base{path.suffix}"],
        str(path),
    )
    register_fields()
    media = MediaFile(str(path))
    for key, value in tags.items():
        setattr(media, key, value)
    media.save()  # pyright: ignore[reportUnknownMemberType]

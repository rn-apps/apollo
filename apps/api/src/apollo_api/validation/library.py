"""Check one indexed library file: its presence, tags, folders and audio (F11.1)."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Final, Literal

from mediafile import MediaFile
from rn_forge.commons.runtime.commands import CommandRunner
from rn_forge.web import WireModel

from apollo_api.media.clean import inspect_tags
from apollo_api.validation.check import (
    REQUIRED_TAGS,
    RequiredTag,
    check_tags,
    leftover_keys,
)

type CheckName = Literal["tag_check", "file_missing", "audio_probe"]
type Rule = Literal[
    "missing-tags", "path-mismatch", "unreadable", "file-missing", "audio"
]

RULES: Final[tuple[Rule, ...]] = (
    "missing-tags",
    "path-mismatch",
    "unreadable",
    "file-missing",
    "audio",
)

_DISC: Final = re.compile(r"(?i)disc\s+(\d+)")
_PROBE: Final = (
    "ffprobe",
    "-v",
    "error",
    "-select_streams",
    "a:0",
    "-show_entries",
    "stream=codec_type",
    "-of",
    "csv=p=0",
)


class TrackCheckOut(WireModel):
    """What the checks found in one track's file."""

    ok: bool
    failed_checks: list[CheckName]
    error: str | None
    missing: list[RequiredTag]
    inconsistent: dict[str, list[str]]  # field -> [expected, actual]
    leftovers: list[str]
    expected_path: str | None


def rules_of(check: TrackCheckOut) -> list[Rule]:
    """Return the rules a check breaks, in `RULES` order."""
    if "file_missing" in check.failed_checks:
        return ["file-missing"]
    broken: dict[Rule, bool] = {
        "missing-tags": bool(check.missing),
        "path-mismatch": bool(check.inconsistent),
        "unreadable": "tag_check" in check.failed_checks
        and not (check.missing or check.inconsistent),
        "audio": "audio_probe" in check.failed_checks,
    }
    return [rule for rule in RULES if broken.get(rule)]


@dataclass(frozen=True, slots=True)
class FileResult:
    """A track's check, with what the same pass learnt about the file."""

    check: TrackCheckOut
    mtime: float | None
    has_art: bool
    filesize: int


@dataclass(frozen=True, slots=True)
class _Tags:
    """What reading the tags gave."""

    missing: list[RequiredTag]
    has_art: bool
    error: str | None


def path_fields(path: Path, root: Path) -> dict[str, str]:
    """Return the tag values a path below `root` states; `{}` when it is too shallow."""
    if not path.is_relative_to(root):
        return {}
    # One Unicode form: a disk may hold either, and beets files names decomposed.
    text = unicodedata.normalize("NFC", str(path.relative_to(root)))
    parts = Path(text).parts
    disc = _DISC.fullmatch(parts[-2]) if len(parts) >= 5 else None
    if disc is None and len(parts) < 4:
        return {}
    base = -5 if disc else -4
    fields = {
        "genres": parts[base],
        "albumartist": parts[base + 1],
        "album": parts[base + 2],
        "title": Path(text).stem,
    }
    if disc:
        fields["disc"] = disc[1]
    return fields


def _read_tags(path: Path) -> _Tags:
    """Read the required tags and whether the file holds a picture."""
    try:
        media = MediaFile(str(path))
        values = {tag: getattr(media, tag) for tag in REQUIRED_TAGS}
        has_art = bool(media.art)  # pyright: ignore[reportUnknownMemberType, reportUnknownArgumentType]
    except Exception as exc:  # noqa: BLE001  # codec-specific exception classes
        return _Tags([], False, str(exc))
    return _Tags(check_tags(values, ()).missing, has_art, None)


def _leftovers(path: Path) -> list[str]:
    """Return the leftover native keys; none when they cannot be read."""
    try:
        return leftover_keys(inspect_tags(path))
    except Exception:  # noqa: BLE001  # advice only, never a failure
        return []


def _probe_error(path: Path, runner: CommandRunner) -> str | None:
    """Return why ffprobe finds no audio stream; `None` when it does or is absent."""
    if not runner.which("ffprobe"):
        return None
    result = runner.run((*_PROBE, str(path)))
    if result.ok and "audio" in result.stdout:
        return None
    lines = [line.strip() for line in result.stderr.splitlines() if line.strip()]
    return lines[-1] if lines else "Audio cannot be decoded"


def _missing_file() -> FileResult:
    """Return the result of a track whose file is gone."""
    check = TrackCheckOut(
        ok=False,
        failed_checks=["file_missing"],
        error="Indexed file is missing",
        missing=[],
        inconsistent={},
        leftovers=[],
        expected_path=None,
    )
    return FileResult(check, None, False, 0)


def evaluate(
    path: Path, destination: Path, root: Path, runner: CommandRunner
) -> FileResult:
    """Check the file at `path`, which beets would file at `destination`; blocking."""
    try:
        stat = path.stat()
    except OSError:
        return _missing_file()
    if not path.is_file():
        return _missing_file()
    tags = _read_tags(path)
    actual = path_fields(path, root)
    inconsistent = {
        field: [expected, actual[field]]
        for field, expected in path_fields(destination, root).items()
        if actual.get(field) and actual[field] != expected
    }
    failed: list[CheckName] = []
    if tags.error is not None or tags.missing or inconsistent:
        failed.append("tag_check")
    probe_error = _probe_error(path, runner)
    if probe_error is not None:
        failed.append("audio_probe")
    check = TrackCheckOut(
        ok=not failed,
        failed_checks=failed,
        error=probe_error or tags.error,
        missing=tags.missing,
        inconsistent=inconsistent,
        leftovers=_leftovers(path),
        expected_path=str(destination),
    )
    return FileResult(check, stat.st_mtime, tags.has_art, stat.st_size)

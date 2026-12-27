"""Plan and copy the audio files an external import brings into the inbox (F8.5)."""

from __future__ import annotations

import shutil
from collections.abc import Sequence
from dataclasses import dataclass
from itertools import count
from pathlib import Path

from pydantic import Field
from rn_forge.commons.fs.paths import PathUtils
from rn_forge.web import ValidationFailed, WireModel, field_error

from apollo_api.index.scan import AUDIO_EXT, audio_paths
from apollo_api.platform.errors import InvalidSourceError
from apollo_api.platform.settings import Settings


class IntakeIn(WireModel):
    """Paths to import, previewed unless `dryRun` is false."""

    paths: list[str] = Field(min_length=1, max_length=100)
    dry_run: bool = True
    plan_token: str | None = None


class IntakeFileOut(WireModel):
    """One file an import would copy."""

    path: str
    size: int


class IntakePlanOut(WireModel):
    """An import's preview: its first files and its totals."""

    files: list[IntakeFileOut]
    file_count: int
    total_size: int
    truncated: bool
    plan_token: str


@dataclass(frozen=True)
class IntakeCopy:
    """One file to copy, with its place in the import's folder."""

    source: Path
    target: str
    size: int
    mtime_ns: int


@dataclass(frozen=True)
class IntakePlan:
    """The folder an import creates and the files it copies there."""

    folder: str
    copies: list[IntakeCopy]


def _sources(paths: Sequence[str]) -> list[Path]:
    """Resolve the given paths, refusing all that are relative or missing together."""
    sources: list[Path] = []
    errors: list[dict[str, str]] = []
    for index, raw in enumerate(paths):
        path = Path(raw.strip()).expanduser()
        if not path.is_absolute():
            message = f"{path} must be an absolute path"
        elif not path.exists():
            message = f"{path} does not exist"
        else:
            sources.append(path.resolve())
            continue
        errors.append(field_error(("paths", index), message))
    if errors:
        raise ValidationFailed("{} invalid path(s)", len(errors), errors=errors)
    return sources


def _require_unmanaged(source: Path, settings: Settings) -> None:
    """Refuse a source that is inside, equal to or contains a folder apollo manages."""
    for folder in (settings.library_root, settings.inbox_path, settings.trash_path):
        managed = folder.resolve()
        if not managed.exists():
            continue
        # By file identity, not text: macOS volumes ignore case.
        if any(p.samefile(managed) for p in (source, *source.parents)) or any(
            p.samefile(source) for p in managed.parents
        ):
            raise InvalidSourceError("{} overlaps a folder apollo manages", source)


def _unused(target: Path, used: set[str]) -> str:
    """Return the target, numbered if an earlier one has its name in any case."""
    name = target.as_posix()
    for number in count(2):
        if name.casefold() not in used:
            break
        name = target.with_name(f"{target.stem} {number}{target.suffix}").as_posix()
    used.add(name.casefold())
    return name


def plan_intake(paths: Sequence[str], settings: Settings) -> IntakePlan:
    """List the audio files under the paths and where each goes in the import's folder."""
    sources = _sources(paths)
    for source in sources:
        _require_unmanaged(source, settings)
    copies: list[IntakeCopy] = []
    seen: set[tuple[int, int]] = set()
    used: set[str] = set()
    for source in sources:
        if source.is_dir():
            found = [(p, p.relative_to(source)) for p in audio_paths(source)]
        elif source.suffix.lower() in AUDIO_EXT:
            found = [(source, Path(source.name))]
        else:
            found = []
        for path, relative in found:
            stat = path.stat()
            key = (stat.st_dev, stat.st_ino)
            if key in seen:
                continue
            seen.add(key)
            copies.append(
                IntakeCopy(
                    path, _unused(relative, used), stat.st_size, stat.st_mtime_ns
                )
            )
    folder = "Import"
    if len(sources) == 1:
        folder = sources[0].name if sources[0].is_dir() else sources[0].stem
    return IntakePlan(folder, copies)


def copy_file(source: Path, target: Path) -> None:
    """Copy one file so that the target appears only when complete."""
    target.parent.mkdir(parents=True, exist_ok=True)
    with PathUtils.atomic_replace(target, copy=False) as tmp:
        shutil.copy2(source, tmp)


def new_folder(inbox: Path, name: str) -> Path:
    """Create a folder in the inbox that no earlier import has, numbering the name."""
    folder = inbox / name
    for number in count(2):
        try:
            folder.mkdir()
            break
        except FileExistsError:
            folder = inbox / f"{name} {number}"
    return folder

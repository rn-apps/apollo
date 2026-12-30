"""Replace a file's audio (F10.2), and put a prepared file in place of a current one."""

from __future__ import annotations

import asyncio
import os
import shutil
import stat
import time
from collections.abc import Mapping
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from beets.library import Library
from mediafile import MediaFile
from rn_forge.commons.fs.paths import PathUtils
from rn_forge.commons.runtime.commands import CommandRunner
from rn_forge.web import DomainConflict, ValidationFailed, WireModel, field_error

from apollo_api.index.actor import LibraryActor
from apollo_api.index.mutations import reload_item
from apollo_api.index.scan import AUDIO_EXT
from apollo_api.media.ffmpeg import AudioError, AudioProbe, probe_audio
from apollo_api.media.files import restore_into
from apollo_api.media.tags import copy_tags
from apollo_api.media.trash import put, trash_path_for
from apollo_api.platform.errors import InvalidSourceError
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import Settings
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.plans import (
    PlanItemOut,
    PlanOut,
    RefusalOut,
    Relocation,
    TagValue,
    TargetState,
)


class ReplaceIn(WireModel):
    """Where the new audio comes from, to preview or apply."""

    source_path: str | None = None
    source_url: str | None = None
    force: bool = False
    dry_run: bool = True
    plan_token: str | None = None


class InboxReplaceIn(ReplaceIn):
    """A replacement of the staged file at `path`."""

    path: str


class CandidateOut(WireModel):
    """The quality of the file that would replace the current one."""

    format: str
    bitrate: int
    samplerate: int
    bitdepth: int
    channels: int
    length: float


class ReplacePlanOut(PlanOut):
    """A replacement's dry run; a URL has no candidate until it is downloaded."""

    candidate: CandidateOut | None


def clock(seconds: float) -> str:
    """Format seconds as `m:ss.ss`."""
    minutes, hundredths = divmod(round(seconds * 100), 6000)
    return f"{minutes}:{hundredths / 100:05.2f}"


def check_source(body: ReplaceIn) -> None:
    """Require exactly one source, and an http or https URL."""
    if (body.source_path is None) == (body.source_url is None):
        raise ValidationFailed("give one of sourcePath or sourceUrl")
    if body.source_url is None:
        return
    try:
        parts = urlsplit(body.source_url)
        valid = parts.scheme in {"http", "https"} and bool(parts.netloc)
    except ValueError:
        valid = False
    if not valid:
        raise ValidationFailed(
            "{} invalid field(s)",
            1,
            errors=[field_error(("sourceUrl",), "must be an http or https URL")],
        )


def _within(path: Path, folder: Path) -> bool:
    """Whether `path` is `folder` or below it, by file identity."""
    return folder.exists() and any(p.samefile(folder) for p in (path, *path.parents))


def require_source(raw: str, settings: Settings, *, target: Path) -> Path:
    """Resolve a source path, refusing what must not replace `target`."""

    def refuse(why: str) -> InvalidSourceError:
        return InvalidSourceError("{} {}", raw, why)

    if not raw or "\0" in raw:
        raise refuse("is not a path")
    inbox = settings.inbox_path
    try:
        path = Path(raw).expanduser()
        if not path.is_absolute():
            path = inbox / path
        if path.is_symlink():
            raise refuse("is a symbolic link")
        resolved = path.resolve(strict=True)
    except (OSError, RuntimeError) as exc:
        raise refuse("does not exist") from exc
    lexical = Path(os.path.abspath(path))
    spellings = (Path(os.path.abspath(inbox)), inbox.resolve())
    if any(lexical.is_relative_to(s) for s in spellings) and not (
        resolved.is_relative_to(inbox.resolve())
    ):
        raise refuse("leaves the inbox")
    staged = inbox.exists() and any(p.samefile(inbox) for p in resolved.parents)
    if not staged and any(
        _within(resolved, folder)
        for folder in (settings.library_root, settings.state_dir)
    ):
        raise refuse("is in a folder apollo manages")
    if not stat.S_ISREG(resolved.stat().st_mode):
        raise refuse("is not a regular file")
    if resolved.suffix.lower() not in AUDIO_EXT:
        raise refuse("is not an audio file")
    if resolved.samefile(target):
        raise refuse("is the file being replaced")
    return resolved


def gate(current: AudioProbe, new: AudioProbe) -> list[tuple[str, str]]:
    """Return why `new` should not replace `current`, as codes and messages."""
    refusals: list[tuple[str, str]] = []
    if abs(current.duration - new.duration) > max(2.0, current.duration * 0.02):
        message = (
            f"duration mismatch: current={current.duration:.3f}s"
            f" proposed={new.duration:.3f}s"
        )
        refusals.append(("duration-mismatch", message))
    lossy = not current.lossless and not new.lossless
    if (
        (current.lossless and not new.lossless)
        or new.samplerate < current.samplerate
        or (0 < new.bitdepth < current.bitdepth)
        or (lossy and new.bitrate < current.bitrate - 8000)
    ):
        refusals.append(
            ("lower-quality", "replacement is lower quality than the current file")
        )
    return refusals


def destination_for(current: Path, suffix: str) -> Path:
    """Return the replaced file's path: the old name with the source's extension."""
    return current.with_suffix(suffix.lower())


def _taken(current: Path, destination: Path) -> tuple[str, str] | None:
    """Return the refusal when another file holds `destination`."""
    # `samefile`: a case-insensitive disk finds `current` under another case.
    if (
        destination != current
        and destination.exists()
        and not destination.samefile(current)
    ):
        return "destination-exists", f"{destination} already exists"
    return None


def _described(probe: AudioProbe) -> dict[str, TagValue]:
    return {
        "format": probe.codec,
        "bitrate": f"{round(probe.bitrate / 1000)} kbps",
        "sample rate": f"{probe.samplerate / 1000:g} kHz",
        "length": clock(probe.duration),
    }


def plan_replace(
    item_id: int,
    path: str,
    current_file: Path,
    body: ReplaceIn,
    settings: Settings,
    runner: CommandRunner,
) -> tuple[PlanItemOut, list[RefusalOut], CandidateOut | None, list[TargetState]]:
    """Describe the replacement and why it is refused; blocks."""
    states = [TargetState(item_id, path, current_file.stat().st_mtime_ns, None)]
    before: dict[str, TagValue] = {"source": str(current_file)}
    if body.source_path is None:
        item = PlanItemOut(
            id=item_id, path=path, before=before, after={"source": body.source_url}
        )
        return item, [], None, states
    raw = body.source_path
    source = require_source(raw, settings, target=current_file)
    states.append(TargetState(-1, str(source), source.stat().st_mtime_ns, None))
    try:
        current = probe_audio(current_file, runner)
    except AudioError as exc:
        raise DomainConflict("{} cannot be read: {}", path, str(exc)) from exc
    try:
        new = probe_audio(source, runner)
    except AudioError as exc:
        raise InvalidSourceError("{} {}", raw, "cannot be decoded") from exc
    destination = destination_for(current_file, source.suffix)
    relocation = (
        None
        if destination == current_file
        else Relocation.model_validate(
            {"from": str(current_file), "to": str(destination)}
        )
    )
    found = [] if body.force else gate(current, new)
    if taken := _taken(current_file, destination):
        found.append(taken)
    item = PlanItemOut(
        id=item_id,
        path=path,
        before=before | _described(current),
        after={"source": str(source)} | _described(new),
        relocation=relocation,
    )
    candidate = CandidateOut(
        format=new.codec,
        bitrate=new.bitrate,
        samplerate=new.samplerate,
        bitdepth=new.bitdepth,
        channels=new.channels,
        length=new.duration,
    )
    refusals = [RefusalOut(id=item_id, code=c, message=m) for c, m in found]
    return item, refusals, candidate, states


def _prepare(current: Path, source: Path, prepared: Path) -> None:
    """Copy `source` to `prepared` carrying only `current`'s tags and pictures."""
    shutil.copyfile(source, prepared)
    MediaFile(str(prepared)).delete()  # pyright: ignore[reportUnknownMemberType]
    # A FLAC's pictures are not part of its tag and outlive `delete`.
    media: Any = MediaFile(str(prepared))
    if media.images:
        del media.images
        media.save()
    copy_tags(current, prepared)


def _quality(probe: AudioProbe) -> str:
    if probe.lossless:
        return "lossless"
    return "lossy-high" if probe.bitrate >= 256_000 else "lossy-low"


async def apply_replace(
    batch: AuditBatch,
    current: Path,
    source: Path,
    *,
    force: bool,
    work: Path,
    item_id: int | None,
    root: Path,
    trash: Path,
    library: LibraryActor,
    runner: CommandRunner,
) -> str | None:
    """Judge `source` and install it in place of `current`; return why it failed."""
    try:
        old = await asyncio.to_thread(probe_audio, current, runner)
        new = await asyncio.to_thread(probe_audio, source, runner)
    except AudioError as exc:
        return str(exc)
    if not force and (refusals := gate(old, new)):
        return refusals[0][1]
    destination = destination_for(current, source.suffix)
    if taken := _taken(current, destination):
        return taken[1]
    prepared = work / f"prepared{destination.suffix}"
    await asyncio.to_thread(_prepare, current, source, prepared)
    return await install(
        batch,
        prepared,
        current,
        destination,
        item_id=item_id,
        root=root,
        trash=trash,
        library=library,
        stamp={
            "apollo_replaced_at": int(time.time()),
            "apollo_hires": int(new.bitdepth >= 24 or new.samplerate > 48000),
            "apollo_quality": _quality(new),
        },
    )


async def install(
    batch: AuditBatch,
    prepared: Path,
    current: Path,
    destination: Path,
    *,
    item_id: int | None,
    root: Path,
    trash: Path,
    library: LibraryActor,
    stamp: Mapping[str, Any],
) -> str | None:
    """Trash `current`, move `prepared` to `destination`; return why it failed.

    With an `item_id` the index is reloaded and stamped. A failure puts both
    files back.
    """
    backup = trash_path_for(current, batch.id, root=root, trash=trash)

    def swap(lib: Library | None) -> None:
        put(current, batch.id, root=root, trash=trash)
        moved = False
        try:
            restore_into(prepared, destination, root=root)
            moved = True
            if lib is not None:
                assert item_id is not None
                reload_item(lib, item_id, destination, stamp)
        except Exception:
            if moved:
                PathUtils.move_no_clobber(destination, prepared)
            PathUtils.move_no_clobber(backup, current)
            raise

    tags_before: dict[str, Any] | None = None
    if item_id is not None:

        def values(lib: Library) -> dict[str, Any]:
            item: Any = lib.get_item(item_id)
            return {key: item.get(key) for key in stamp}

        # What undo puts back.
        tags_before = await library.run(values)

    async with batch.step(
        AuditOp.FILE_REPLACE,
        item_id=item_id,
        path_before=str(current),
        path_after=str(destination),
        backup_path=str(backup),
        tags_before=tags_before,
        tags_after=None if item_id is None else dict(stamp),
    ) as step:
        if item_id is None:
            await asyncio.to_thread(swap, None)
        else:
            await library.run(swap)
    return step.error

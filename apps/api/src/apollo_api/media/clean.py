"""Find and remove the native tags that no mediafile field maps (mp3, m4a, flac)."""

from __future__ import annotations

import inspect
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

import mutagen
from mediafile import ListMediaField, MediaFile
from mutagen.flac import FLAC
from mutagen.id3 import (
    ID3,
    Frames,  # pyright: ignore[reportUnknownVariableType]
    ID3NoHeaderError,
    ID3TimeStamp,
)
from mutagen.mp4 import MP4
from rn_forge.commons.fs.paths import PathUtils

type TagText = str | list[str]

#: Kept although no field maps them: every encoder writes TSSE, iTunSMPB is gapless data.
KEPT: Final = frozenset({"TSSE", "----:com.apple.iTunes:iTunSMPB"})
#: Keys whose several values are never trimmed: timed lyric lines and pictures.
_NEVER_MULTI: Final = frozenset({"SYLT", "APIC", "covr"})
_FORMATS: Final = frozenset({"MP3", "MP4", "FLAC"})
_ID3V1_SIZE: Final = 128
_REPR_LIMIT: Final = 500


@dataclass(frozen=True, slots=True)
class CleanReport:
    """What cleaning a file would change, keyed by native tag key."""

    unknown_frames: dict[str, TagText]
    multi_valued: dict[str, list[str]]
    has_id3v1: bool
    migrated: dict[str, str]

    @property
    def is_clean(self) -> bool:
        """Whether cleaning would change nothing."""
        return not (self.unknown_frames or self.multi_valued or self.has_id3v1)


def _styles() -> Iterator[tuple[Any, bool]]:
    """Yield each mediafile storage style, and whether a list field uses it."""
    # Built on each call: `register_fields()` adds fields at start-up.
    for name in MediaFile.fields():  # pyright: ignore[reportUnknownMemberType, reportUnknownVariableType]
        descriptor: Any = inspect.getattr_static(MediaFile, name)  # pyright: ignore[reportUnknownArgumentType]
        # A `DateField` also keeps styles in its year field (the Vorbis `YEAR`).
        for holder in (descriptor, getattr(descriptor, "_year_field", None)):
            for style in getattr(holder, "_styles", ()):
                yield style, isinstance(descriptor, ListMediaField)


def _maps(style: Any, fmt: str, key: str) -> bool:
    """Whether a storage style reads the native key in this format."""
    if fmt not in style.formats:
        return False
    if fmt == "MP3":
        frame_id, _, rest = key.partition(":")
        if frame_id == "TXXX":
            return style.key == "TXXX" and style.description.casefold() == (
                rest.casefold()
            )
        if frame_id == "UFID":
            return style.key == key
        return style.key.partition(":")[0] == frame_id
    if fmt == "MP4" and not key.startswith("----:"):
        return style.key == key
    return style.key.casefold() == key.casefold()


def _text(value: Any) -> str:
    """Return one tag value as text; MP4 freeform values are bytes."""
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    return str(value)


def _tag_text(value: Any) -> TagText:
    """Return a tag as its text (a list when several), else its cut-off `repr`."""
    values: Any = getattr(value, "text", value)
    if isinstance(values, str):
        return values
    if (
        isinstance(values, list)
        and values
        and all(isinstance(v, str | bytes | ID3TimeStamp) for v in values)  # pyright: ignore[reportUnknownVariableType]
    ):
        texts = [_text(v) for v in values]  # pyright: ignore[reportUnknownVariableType]
        return texts[0] if len(texts) == 1 else texts
    return repr(value)[:_REPR_LIMIT]


def _format(path: Path) -> str | None:
    """Return the container's mutagen class name when it is one that is cleaned."""
    native: Any = mutagen.File(path)  # pyright: ignore[reportUnknownMemberType, reportPrivateImportUsage]
    name = type(native).__name__
    return name if name in _FORMATS else None


def _load(path: Path, fmt: str) -> Any:
    """Return the object holding the file's native tags, without ID3v1 values."""
    if fmt == "MP3":
        try:
            return ID3(path, load_v1=False)
        except ID3NoHeaderError:
            return ID3()
    return MP4(path) if fmt == "MP4" else FLAC(path)


def _tags(native: Any, fmt: str) -> Any:
    """Return the key-to-value mapping: an `ID3` is its own, others have `.tags`."""
    if fmt == "MP3":
        return native
    return native.tags if native.tags is not None else {}


def _id3v1_block(path: Path) -> bytes | None:
    """Return the trailing ID3v1 block, if the file has one."""
    if path.stat().st_size < _ID3V1_SIZE:
        return None
    with path.open("rb") as stream:
        stream.seek(-_ID3V1_SIZE, 2)
        block = stream.read(_ID3V1_SIZE)
    return block if block.startswith(b"TAG") else None


def _id3v1_values(block: bytes) -> dict[str, str]:
    """Return the useful ID3v1 values by the ID3v2 frame that would hold each."""

    def text(start: int, end: int) -> str:
        return block[start:end].decode("latin-1").rstrip("\0 ")

    year = text(93, 97)
    track = block[126] if block[125] == 0 else 0
    values = {
        "TIT2": text(3, 33),
        "TPE1": text(33, 63),
        "TALB": text(63, 93),
        "TDRC": year if year.isdigit() else "",
        "TRCK": str(track) if track else "",
    }
    return {frame: value for frame, value in values.items() if value}


def inspect_tags(path: Path) -> CleanReport:
    """Report what `clean` would remove, trim, strip and migrate; writes nothing."""
    unknown: dict[str, TagText] = {}
    multi: dict[str, list[str]] = {}
    migrated: dict[str, str] = {}
    fmt = _format(path)
    if fmt is None:
        return CleanReport(unknown, multi, False, migrated)
    native = _load(path, fmt)
    tags = _tags(native, fmt)
    styles = list(_styles())
    for key in list(tags.keys()):
        frame_id = key.partition(":")[0] if fmt == "MP3" else key
        if frame_id in KEPT:
            continue
        uses = [is_list for style, is_list in styles if _maps(style, fmt, key)]
        if not uses:
            unknown[key] = _tag_text(tags[key])
            continue
        if any(uses) or frame_id in _NEVER_MULTI:
            continue
        values: Any = getattr(tags[key], "text", None) if fmt == "MP3" else tags[key]
        if isinstance(values, list) and len(values) > 1:  # pyright: ignore[reportUnknownArgumentType]
            multi[key] = [_text(v) for v in values]  # pyright: ignore[reportUnknownVariableType]
    block = _id3v1_block(path) if fmt == "MP3" else None
    if block is not None:
        migrated = {
            frame: value
            for frame, value in _id3v1_values(block).items()
            if not tags.getall(frame)
        }
    return CleanReport(unknown, multi, block is not None, migrated)


def clean(path: Path) -> None:
    """Apply `inspect_tags`' report to the file, replacing it atomically."""
    report = inspect_tags(path)
    fmt = _format(path)
    if fmt is None or report.is_clean:
        return
    with PathUtils.atomic_replace(path) as tmp:
        native = _load(tmp, fmt)
        tags = _tags(native, fmt)
        for key in report.unknown_frames:
            del tags[key]
        for key in report.multi_valued:
            if fmt == "MP3":
                tags[key].text = tags[key].text[:1]
            else:
                tags[key] = tags[key][:1]
        for frame, value in report.migrated.items():
            tags.add(Frames[frame](encoding=3, text=[value]))
        if fmt == "MP3":
            native.save(tmp, v1=0)
        else:
            native.save()

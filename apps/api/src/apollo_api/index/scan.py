"""Index audio files found below the library root."""

from __future__ import annotations

from pathlib import Path

from beets.library import Item, Library
from beets.util import bytestring_path

AUDIO_EXT = {".mp3", ".m4a", ".flac", ".aac", ".alac", ".wav", ".aiff", ".ogg", ".opus"}
EXCLUDE_DIRS = {"mp3.out"}


def _multidisc(item: object) -> int:
    """Return whether a track needs an explicit disc directory."""
    return 1 if (getattr(item, "disc", 0) or 0) > 0 else 0


def audio_paths(root: Path) -> list[Path]:
    """Enumerate supported audio files below `root` deterministically."""
    return [
        path
        for path in sorted(root.rglob("*"))
        if path.is_file()
        and path.suffix.lower() in AUDIO_EXT
        and not any(part in EXCLUDE_DIRS for part in path.relative_to(root).parts)
    ]


def scan_paths(lib: Library, root: Path) -> int:
    """Index untracked files without moving, retagging or deleting media; return the count added."""
    known = {item.path for item in lib.items()}
    added = 0
    for path in audio_paths(root):
        byte_path = bytestring_path(str(path))
        if byte_path in known:
            continue
        try:
            item = Item.from_path(byte_path)
        except Exception as exc:  # noqa: BLE001  # beets exposes codec-specific exception classes
            item = Item(path=byte_path)
            item["apollo_scan_error"] = str(exc)
        item.added = path.stat().st_mtime
        item["apollo_multidisc"] = _multidisc(item)
        lib.add(item)
        added += 1
    return added

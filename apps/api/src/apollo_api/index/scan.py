"""Index audio files found below the library root."""

from __future__ import annotations

from collections.abc import Sequence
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


def untracked_paths(lib: Library, paths: Sequence[Path]) -> list[Path]:
    """Return the given paths that no indexed item points at, in order."""
    known = {item.path for item in lib.items()}
    return [path for path in paths if bytestring_path(str(path)) not in known]


def add_item(lib: Library, path: Path) -> int:
    """Index one file without touching media; return the new item id."""
    byte_path = bytestring_path(str(path))
    try:
        item = Item.from_path(byte_path)
    except Exception as exc:  # noqa: BLE001  # beets exposes codec-specific exception classes
        item = Item(path=byte_path)
        item["apollo_scan_error"] = str(exc)
    item.added = path.stat().st_mtime
    item["apollo_multidisc"] = _multidisc(item)
    new_id = lib.add(item)
    assert new_id is not None
    return new_id


def add_paths(lib: Library, paths: Sequence[Path]) -> int:
    """Index the given files without touching media; return the count added."""
    for path in paths:
        add_item(lib, path)
    return len(paths)


def scan_paths(lib: Library, root: Path) -> int:
    """Index untracked files without moving, retagging or deleting media; return the count added."""
    return add_paths(lib, untracked_paths(lib, audio_paths(root)))

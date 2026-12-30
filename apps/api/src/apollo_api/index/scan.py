"""Index audio files found below the library root."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import NamedTuple

from beets.library import Item, Library
from beets.util import bytestring_path
from rn_forge.commons import AppLogger

AUDIO_EXT = {".mp3", ".m4a", ".flac", ".aac", ".alac", ".wav", ".aiff", ".ogg", ".opus"}
EXCLUDE_DIRS = {"mp3.out"}

_LOG = AppLogger.get_logger("apollo.scan")


class Added(NamedTuple):
    """Counts from indexing a set of files."""

    added: int
    unreadable: int


def multidisc(item: object) -> int:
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
    return _index_file(lib, path)[0]


def _index_file(lib: Library, path: Path) -> tuple[int, bool]:
    """Index one file; return the new item id and whether the file was readable."""
    readable = True
    byte_path = bytestring_path(str(path))
    try:
        item = Item.from_path(byte_path)
    except Exception as exc:  # noqa: BLE001  # beets exposes codec-specific exception classes
        item = Item(path=byte_path)
        item["apollo_scan_error"] = str(exc)
        readable = False
        _LOG.warning("unreadable file | path={} | error={}", path, str(exc))
    item.added = path.stat().st_mtime
    item["apollo_multidisc"] = multidisc(item)
    new_id = lib.add(item)
    assert new_id is not None
    return new_id, readable


def add_paths(lib: Library, paths: Sequence[Path]) -> Added:
    """Index the given files without touching media; return the counts."""
    unreadable = 0
    for path in paths:
        _, readable = _index_file(lib, path)
        unreadable += not readable
    return Added(len(paths), unreadable)


def scan_paths(lib: Library, root: Path) -> int:
    """Index untracked files without moving, retagging or deleting media; return the count added."""
    return add_paths(lib, untracked_paths(lib, audio_paths(root))).added

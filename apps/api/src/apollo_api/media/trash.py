"""The trash store: files are only ever moved here, never deleted."""

from __future__ import annotations

import hashlib
import os
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path, PurePath

from rn_forge.commons.fs.paths import PathUtils


def trash_path_for(path: Path, batch_id: str, *, root: Path, trash: Path) -> Path:
    """Where `put` moves `path`: `trash/<batch_id>/<path relative to root>`."""
    resolved = PathUtils.assert_within(root, path)
    return trash / batch_id / resolved.relative_to(root.resolve())


def put(path: Path, batch_id: str, *, root: Path, trash: Path) -> Path:
    """Move `path` into the batch's trash and return where it went; never deletes."""
    return PathUtils.move_no_clobber(
        path, trash_path_for(path, batch_id, root=root, trash=trash)
    )


def keep(data: bytes, batch_id: str, name: str, *, trash: Path) -> Path:
    """Save replaced picture bytes under the batch's trash and return the path."""
    digest = hashlib.sha1(data, usedforsecurity=False).hexdigest()[:8]
    kept = trash / batch_id / "artwork" / f"{name}-{digest}"
    kept.parent.mkdir(parents=True, exist_ok=True)
    kept.write_bytes(data)
    return kept


_BATCH_ID = re.compile(r"[0-9a-fA-F]{32}")


@dataclass(frozen=True, slots=True)
class TrashFile:
    """A file (or link) in the trash."""

    key: str  # NFC, casefolded posix path under the trash: the disk ignores case
    path: Path  # as named on disk, under the resolved trash
    bytes: int
    mtime_ns: int


def _key(parts: tuple[str, ...]) -> str:
    return unicodedata.normalize("NFC", "/".join(parts)).casefold()


def list_trash(trash: Path) -> list[TrashFile]:
    """List every file and link under the trash by key, entering no link."""
    root = trash.resolve()
    found: list[TrashFile] = []
    for folder, folders, names in os.walk(root, followlinks=False):
        parent = Path(folder)
        links = [name for name in folders if (parent / name).is_symlink()]
        for name in [*names, *links]:
            path = parent / name
            info = path.lstat()
            key = _key(path.relative_to(root).parts)
            found.append(TrashFile(key, path, info.st_size, info.st_mtime_ns))
    return sorted(found, key=lambda file: file.key)


def check_trash(trash: Path, library: Path) -> None:
    """Raise `ValueError` when deleting under `trash` could reach outside it or the library."""
    if trash.is_symlink():
        raise ValueError("the trash folder is a link; nothing is removed")
    root = trash.resolve()
    music = library.resolve()
    if root.is_relative_to(music) or music.is_relative_to(root):
        raise ValueError("the trash folder overlaps the library; nothing is removed")


def reference_keys(backup_path: str, trash: Path) -> set[str]:
    """Return the keys a recorded backup path, absolute or relative, may name.

    More than one when a folder above or below the trash looks like it: each counts
    as referenced, so that none is taken for an orphan.
    """
    parts = PurePath(backup_path).parts
    return {
        _key(parts[index + 1 :])
        for index in range(len(parts) - 1)
        if parts[index] == trash.name and _BATCH_ID.fullmatch(parts[index + 1])
    }


def delete_trashed(file: TrashFile, *, trash: Path) -> None:
    """Delete one trashed file or link, then its emptied folders; never outside the trash."""
    root = trash.resolve()
    if not file.path.parent.resolve().is_relative_to(root):
        raise ValueError(f"{file.path} is outside the trash")
    file.path.unlink()
    PathUtils.prune_empty_parents(file.path.parent, root)

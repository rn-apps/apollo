"""The trash store: files are only ever moved here, never deleted."""

from __future__ import annotations

from pathlib import Path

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

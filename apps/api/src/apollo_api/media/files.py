"""File moves bounded to the library root."""

from __future__ import annotations

from pathlib import Path

from rn_forge.commons.fs.paths import PathUtils


def move_within(source: Path, destination: Path, *, root: Path) -> Path:
    """Move a file inside `root`, never overwriting; prune emptied source dirs."""
    PathUtils.assert_within(root, source)
    PathUtils.assert_within(root, destination)
    PathUtils.move_no_clobber(source, destination)
    PathUtils.prune_empty_parents(source.parent, root)
    return destination

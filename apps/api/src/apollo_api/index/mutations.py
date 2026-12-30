"""Index mutations: write tags and move files, run on the library actor."""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Any

from beets.library import Library
from beets.util import bytestring_path
from mediafile import MediaFile
from rn_forge.commons.fs.paths import PathUtils

from apollo_api.index.scan import multidisc
from apollo_api.media.artwork import write_artwork
from apollo_api.media.files import move_within


def _item(lib: Library, item_id: int) -> Any:
    item = lib.get_item(item_id)
    if item is None:
        raise LookupError(f"track {item_id} not found")
    return item


def write_file_tags(path: Path, changes: Mapping[str, Any]) -> None:
    """Write the changed fields that have a tag to the file, atomically."""
    fields = set(MediaFile.fields())
    file_changes = {k: v for k, v in changes.items() if k in fields}
    if file_changes:
        with PathUtils.atomic_replace(path) as tmp:
            media = MediaFile(str(tmp))
            media.update(file_changes)  # pyright: ignore[reportUnknownMemberType]
            media.save()  # pyright: ignore[reportUnknownMemberType]


def write_tags(lib: Library, item_id: int, changes: Mapping[str, Any]) -> None:
    """Write the changed fields to the file atomically, then to the index."""
    item = _item(lib, item_id)
    write_file_tags(item.filepath, changes)
    for key, value in changes.items():
        item[key] = value
    if "disc" in changes:
        item["apollo_multidisc"] = multidisc(item)
    item.mtime = item.current_mtime()
    item.store()


def write_item_artwork(lib: Library, item_id: int, data: bytes | None) -> None:
    """Embed or remove the item's picture, then refresh the index."""
    item = _item(lib, item_id)
    write_artwork(item.filepath, data)
    if "apollo_has_art" in item:
        del item["apollo_has_art"]  # unknown again, so the web asks
    item.mtime = item.current_mtime()
    item.store()


def move_item(lib: Library, item_id: int, destination: Path, *, root: Path) -> None:
    """Move the item's file inside `root` and repoint the index."""
    item = _item(lib, item_id)
    move_within(item.filepath, destination, root=root)
    item.path = bytestring_path(str(destination))
    item.store()


def remove_item(lib: Library, item_id: int) -> None:
    """Drop the item from the index; never touches its file."""
    _item(lib, item_id).remove(delete=False)


def reread_item(lib: Library, item_id: int) -> None:
    """Re-read the item's tags from its file into the index."""
    item = _item(lib, item_id)
    item.read()
    item["apollo_filesize"] = Path(item.filepath).stat().st_size
    item.store()


def reload_item(
    lib: Library, item_id: int, path: Path, values: Mapping[str, Any]
) -> None:
    """Point the item at `path`, re-read its file and set `values`; None removes."""
    item = _item(lib, item_id)
    item.path = bytestring_path(str(path))
    item.read()
    for key, value in values.items():
        if value is not None:
            item[key] = value
        elif key in item:
            del item[key]
    item["apollo_filesize"] = path.stat().st_size
    item.mtime = item.current_mtime()
    item.store()

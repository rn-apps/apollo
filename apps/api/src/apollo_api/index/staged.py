"""Where beets would file a file that is not in the index."""

from __future__ import annotations

import os
from pathlib import Path

from beets.library import Item, Library
from beets.util import bytestring_path

from apollo_api.index.scan import multidisc


class StagedItem(Item):
    """An item with no id (ADR-0018 gives staged files none); paths need only `lib`."""

    def _check_db(self, need_id: bool = True) -> Library:
        """Require the library but never a database row."""
        return super()._check_db(need_id=False)


def staged_destination(lib: Library, path: Path) -> Path:
    """Return the file's destination relative to the library root, storing nothing."""
    item = StagedItem(lib)
    byte_path = bytestring_path(str(path))
    item.read(byte_path)
    item.path = byte_path
    item["apollo_multidisc"] = multidisc(item)
    return Path(os.fsdecode(item.destination(relative_to_libdir=True)))

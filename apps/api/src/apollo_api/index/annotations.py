"""The keys annotations are stored under (ADR-0010)."""

from __future__ import annotations

import re
import unicodedata
from pathlib import Path


def annotation_key(value: str) -> str:
    """NFC-normalise, casefold and collapse the whitespace of a name."""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", value).casefold()).strip()


def album_key(item_path: Path, library_root: Path) -> str | None:
    """Key the album folder, `Disc N` collapsed; None unless it is under the root."""
    folder = item_path.parent
    if re.fullmatch(r"Disc\s+\d+", folder.name, re.IGNORECASE):
        folder = folder.parent
    if folder == library_root or not folder.is_relative_to(library_root):
        return None
    return annotation_key(str(folder.relative_to(library_root)))

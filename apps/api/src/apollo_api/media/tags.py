"""Copy every tag of one audio file onto another."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from mediafile import MediaFile

from apollo_api.media.fields import register_fields


def copy_tags(source: Path, destination: Path) -> None:
    """Write `source`'s tags and pictures onto `destination`."""
    register_fields()
    original = MediaFile(str(source))
    values: dict[str, Any] = {}
    for field in MediaFile.readable_fields():
        try:
            value = getattr(original, field)
        except AttributeError, TypeError, ValueError:
            continue
        if value not in (None, "", []):
            values[field] = value
    writable = set(MediaFile.fields())
    target = MediaFile(str(destination))
    # Lists last: setting `genre` after `genres` would drop entries.
    for field, value in sorted(values.items(), key=lambda i: isinstance(i[1], list)):
        if field in writable:
            setattr(target, field, value)
    target.save()  # pyright: ignore[reportUnknownMemberType]

"""Apollo's custom beets and mediafile fields, registered once."""

from __future__ import annotations

import mediafile
from beets.dbcore import types
from beets.library import Item
from beets.library.fields import TYPE_BY_FIELD

_registered = False

_INTEGER_FIELDS = (
    "apollo_filesize",
    "apollo_file_missing",
    "apollo_has_art",
    "apollo_multidisc",
    "apollo_hires",
    "apollo_needs_review",
    "apollo_replaced_at",
    "apollo_trimmed_at",
)


def register_fields() -> None:
    """Register Apollo's item types and mediafile fields; idempotent, never at import."""
    global _registered
    if _registered:
        return
    Item._types = {  # type: ignore[method-assign, assignment]
        **getattr(Item, "_types", {}),
        **dict.fromkeys(_INTEGER_FIELDS, types.INTEGER),
        "labels": types.MULTI_VALUE_DSV,
    }
    # beets pads `$disc` to two digits; the library's folders are `Disc 1`.
    TYPE_BY_FIELD["disc"] = types.INTEGER
    mediafile.MediaFile.add_field(  # pyright: ignore[reportUnknownMemberType]
        "legacy_id",
        mediafile.MediaField(
            mediafile.MP3DescStorageStyle("ID"),
            mediafile.MP4StorageStyle("----:com.apple.iTunes:ID"),
            mediafile.StorageStyle("ID"),
        ),
    )
    mediafile.MediaFile.add_field(  # pyright: ignore[reportUnknownMemberType]
        "labels",
        mediafile.ListMediaField(
            mediafile.MP3ListDescStorageStyle("LABELS"),
            mediafile.MP4ListStorageStyle("----:com.apple.iTunes:LABELS"),
            mediafile.ListStorageStyle("LABELS"),
        ),
    )
    mediafile.MediaFile.add_field(  # pyright: ignore[reportUnknownMemberType]
        "apollo_source",
        mediafile.MediaField(
            mediafile.MP3DescStorageStyle("APOLLO_SOURCE"),
            mediafile.MP4StorageStyle("----:com.apple.iTunes:APOLLO_SOURCE"),
            mediafile.StorageStyle("APOLLO_SOURCE"),
        ),
    )
    mediafile.MediaFile.add_field(  # pyright: ignore[reportUnknownMemberType]
        "apollo_needs_review",
        mediafile.MediaField(
            mediafile.MP3DescStorageStyle("APOLLO_NEEDS_REVIEW"),
            mediafile.MP4StorageStyle("----:com.apple.iTunes:APOLLO_NEEDS_REVIEW"),
            mediafile.StorageStyle("APOLLO_NEEDS_REVIEW"),
        ),
    )
    Item._media_fields.update(  # pyright: ignore[reportPrivateUsage]
        {"legacy_id", "labels", "apollo_source", "apollo_needs_review"}
    )
    _registered = True

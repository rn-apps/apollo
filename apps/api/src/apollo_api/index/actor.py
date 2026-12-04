"""The single owner of beets' Library: one thread, every call queued (ADR-0005)."""

from __future__ import annotations

from functools import partial

from beets import config
from beets.library import Library
from rn_forge.commons import ThreadActor

from apollo_api.media.fields import register_fields
from apollo_api.platform.settings import Settings

type LibraryActor = ThreadActor[Library]


def _open(settings: Settings) -> Library:
    """Register apollo's fields, load the generated config and open the library."""
    register_fields()
    config.clear()
    config.read(user=False, defaults=True)
    config.set_file(str(settings.config_path))
    return Library(str(settings.beets_db_path), str(settings.library_root))


def open_library_actor(settings: Settings) -> LibraryActor:
    """Start the beets actor; `prepare(settings)` must have written the config."""
    return ThreadActor(
        partial(_open, settings),
        name="beets-actor",
        on_close=Library._close,  # pyright: ignore[reportPrivateUsage]
    )

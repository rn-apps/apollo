"""The single owner of beets' Library: one thread, every call queued (ADR-0005)."""

from __future__ import annotations

from collections.abc import Callable
from concurrent.futures import Future
from functools import partial, update_wrapper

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


class _BeetsActor(ThreadActor[Library]):
    """Binds beets' music directory for every call.

    beets keeps it in a context variable and stores paths relative to it, and a
    call runs in its caller's context, where `Library()` never set it.
    """

    def submit[T](self, fn: Callable[[Library], T]) -> Future[T]:
        """Queue ``fn(library)`` with the music directory bound."""

        def bound(lib: Library) -> T:
            with lib.music_dir_context():
                return fn(lib)

        # The actor's log names the call, not this wrapper.
        named = fn.func if isinstance(fn, partial) else fn
        return super().submit(update_wrapper(bound, named))


def open_library_actor(settings: Settings) -> LibraryActor:
    """Start the beets actor; `prepare(settings)` must have written the config."""
    return _BeetsActor(
        partial(_open, settings),
        name="beets-actor",
        on_close=Library._close,  # pyright: ignore[reportPrivateUsage]
    )

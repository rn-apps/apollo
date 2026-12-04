"""Lazily rebuilt, actor-backed projections of the beets index (ADR-0006).

Every read that walks the whole library has to run on the beets actor, and the
actor is strictly serial, so an uncached full-library walk does not just cost
its own latency, it blocks every other read for the same duration. Each
projection holds one snapshot, rebuilt on the actor when stale, with concurrent
rebuilds coalesced onto a single future so a burst of requests triggers one
walk, and dropped on any mutation.
"""

from __future__ import annotations

import asyncio
import threading
import weakref
from collections.abc import Callable
from concurrent.futures import Future
from typing import Any

from rn_forge.commons import ThreadActor

_REGISTRY: weakref.WeakSet[Snapshot[Any]] = weakref.WeakSet()


class Snapshot[T]:
    """Hold one lazily built projection of the library, rebuilt on the actor.

    ``build`` runs on the actor thread with the actor's resource; it must return
    plain data that is safe to share across threads and is not mutated by
    callers afterwards.
    """

    def __init__(self, build: Callable[[Any], T]) -> None:
        self._build = build
        self._lock = threading.Lock()
        self._snapshot: T | None = None
        self._building: Future[T] | None = None
        _REGISTRY.add(self)

    def invalidate(self) -> None:
        """Discard the snapshot, and any build in flight, without rebuilding."""
        with self._lock:
            self._snapshot = None
            self._building = None

    async def get(self, actor: ThreadActor[Any]) -> T:
        """Return the snapshot, building it once on the actor when stale."""
        with self._lock:
            if self._snapshot is not None:
                return self._snapshot
            building = self._building
            if building is None:
                building = self._building = actor.submit(self._build)
            future = building
        result = await asyncio.wrap_future(future)
        with self._lock:
            if self._building is future:
                self._snapshot = result
                self._building = None
        return result


def invalidate_all() -> None:
    """Discard every live snapshot; called on any library mutation."""
    for snapshot in list(_REGISTRY):
        snapshot.invalidate()

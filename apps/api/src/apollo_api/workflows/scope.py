"""A selection of tracks, shared by the routes that act on many."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Self

from beets.library import Item, Library
from pydantic import Field, model_validator
from rn_forge.web import WireModel

from apollo_api.index.reads import query_items


class TrackScope(WireModel):
    """A selection of tracks: explicit ids, or a beets query."""

    ids: list[int] | None = Field(default=None, min_length=1, max_length=5000)
    query: str | None = None

    @model_validator(mode="after")
    def _exactly_one(self) -> Self:
        if (self.ids is None) == (self.query is None):
            raise ValueError("give exactly one of ids and query")
        return self


def scope_items(lib: Library, scope: TrackScope) -> list[Item]:
    """Return the scope's items on the actor, each once; unknown ids are dropped."""
    if scope.ids is None:
        return query_items(lib, scope.query or "")
    return items_by_id(lib, scope.ids)


def items_by_id(lib: Library, ids: Iterable[int]) -> list[Item]:
    """Return the ids' items on the actor, each once; unknown ids are dropped."""
    items = (lib.get_item(item_id) for item_id in dict.fromkeys(ids))
    return [item for item in items if item is not None]

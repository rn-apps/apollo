"""Reading and replacing whole annotation rows, shared by writes and undo."""

from __future__ import annotations

from typing import Final, Literal

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.index.facets import configure_no_split
from apollo_api.index.snapshot import invalidate_all
from apollo_api.workflows.models import AlbumAnnotation, ArtistAnnotation, ArtistType
from apollo_api.workflows.plans import TagValue

type Kind = Literal["artist", "album"]
#: Every column of an annotation but `updated_at`.
type Row = dict[str, TagValue]

KEY_COLUMNS: Final[dict[Kind, str]] = {"artist": "key", "album": "album_key"}
_MODELS: Final[dict[Kind, type[ArtistAnnotation | AlbumAnnotation]]] = {
    "artist": ArtistAnnotation,
    "album": AlbumAnnotation,
}
#: The types whose names are never split.
GROUP_TYPES: Final = frozenset(
    {ArtistType.BAND, ArtistType.DUO, ArtistType.TROUPE, ArtistType.ORCHESTRA}
)


def ref(kind: Kind, key: str) -> str:
    """Return how an audit entry names an annotation."""
    return f"annotation:{kind}:{key}"


def display_name(kind: Kind, row: Row) -> str:
    """Return the name of the artist or album an annotation is about."""
    if kind == "artist":
        return str(row["display_name"])
    return f"{row['albumartist']} — {row['album']}"


def label(kind: Kind, row: Row) -> str:
    """Return how a plan names an annotation."""
    return f"{kind.title()}: {display_name(kind, row)}"


async def load_row(
    sessions: async_sessionmaker[AsyncSession], kind: Kind, key: str
) -> Row | None:
    """Return the annotation's row, or None."""
    async with sessions() as session:
        found = await session.get(_MODELS[kind], key)
        return None if found is None else _row(found)


async def load_rows(
    sessions: async_sessionmaker[AsyncSession], kind: Kind
) -> list[Row]:
    """Return the row of every annotation of the kind."""
    async with sessions() as session:
        found = (await session.execute(select(_MODELS[kind]))).scalars()
        return [_row(model) for model in found]


def _row(found: ArtistAnnotation | AlbumAnnotation) -> Row:
    row: Row = {
        column.key: getattr(found, column.key)
        for column in found.__table__.columns
        if column.key != "updated_at"
    }
    if isinstance(artist_type := row.get("artist_type"), ArtistType):
        row["artist_type"] = artist_type.value
    return row


async def replace_row(
    sessions: async_sessionmaker[AsyncSession],
    kind: Kind,
    *,
    remove: str | None,
    add: Row | None,
) -> None:
    """Delete the row keyed `remove`, then insert `add`, in one transaction."""
    async with sessions() as session:
        if remove is not None:
            found = await session.get(_MODELS[kind], remove)
            if found is not None:
                await session.delete(found)
                await session.flush()
        if add is not None:
            values = dict(add)
            if kind == "artist":
                values["artist_type"] = ArtistType(str(values["artist_type"]))
            session.add(_MODELS[kind](**values))
        await session.commit()


async def refresh_no_split(sessions: async_sessionmaker[AsyncSession]) -> None:
    """Load the protected names and drop every snapshot built without them."""
    query = select(ArtistAnnotation.display_name).where(
        or_(
            ArtistAnnotation.no_split,
            ArtistAnnotation.artist_type.in_(GROUP_TYPES),
        )
    )
    async with sessions() as session:
        names = list((await session.execute(query)).scalars())
    configure_no_split(names)
    invalidate_all()

"""Workflow tables: playlists and the annotations apollo owns."""

from __future__ import annotations

import enum
from datetime import datetime

from rn_forge.sqlalchemy import Base, UTCDateTime
from sqlalchemy import ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from apollo_api.platform.models import enum_column, new_id, utcnow


class PlaylistKind(enum.StrEnum):
    """Distinguish persisted membership from live-query membership."""

    STATIC = "static"
    SMART = "smart"


class Playlist(Base):
    """Playlist definition and ordered static memberships."""

    __tablename__ = "playlist"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(200), unique=True)
    kind: Mapped[PlaylistKind] = mapped_column(
        enum_column(PlaylistKind), default=PlaylistKind.STATIC
    )
    query: Mapped[str | None] = mapped_column(Text)
    description: Mapped[str | None] = mapped_column(Text)
    export_path: Mapped[str | None] = mapped_column(Text)
    #: The Music.app playlist this was imported from, when it came from an export.
    #: Matching on the persistent id rather than the name keeps re-import
    #: idempotent across a rename on either side.
    apple_persistent_id: Mapped[str | None] = mapped_column(String(32), unique=True)
    apple_imported_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow
    )
    tracks: Mapped[list[PlaylistTrack]] = relationship(
        back_populates="playlist",
        cascade="all, delete-orphan",
        order_by="PlaylistTrack.position",
    )


class PlaylistTrack(Base):
    """Ordered item reference belonging to a static playlist."""

    __tablename__ = "playlist_track"
    __table_args__ = (UniqueConstraint("playlist_id", "item_id"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    playlist_id: Mapped[str] = mapped_column(
        ForeignKey("playlist.id", ondelete="CASCADE"), index=True
    )
    item_id: Mapped[int] = mapped_column(Integer, index=True)
    position: Mapped[int] = mapped_column(Integer)
    playlist: Mapped[Playlist] = relationship(back_populates="tracks")


class ArtistType(enum.StrEnum):
    """Supported non-derivable artist classifications."""

    SOLO = "solo"
    DUO = "duo"
    BAND = "band"
    TROUPE = "troupe"
    ORCHESTRA = "orchestra"
    UNKNOWN = "unknown"


class ArtistAnnotation(Base):
    """Non-derivable artist facts keyed by a normalized display name."""

    __tablename__ = "artist_annotation"
    key: Mapped[str] = mapped_column(String, primary_key=True)
    display_name: Mapped[str] = mapped_column(String)
    artist_type: Mapped[ArtistType] = mapped_column(
        enum_column(ArtistType), default=ArtistType.UNKNOWN
    )
    sort_name: Mapped[str | None] = mapped_column(String, default=None)
    born: Mapped[str | None] = mapped_column(String, default=None)
    died: Mapped[str | None] = mapped_column(String, default=None)
    country: Mapped[str | None] = mapped_column(String, default=None)
    mb_artistid: Mapped[str | None] = mapped_column(String, default=None)
    avatar_path: Mapped[str | None] = mapped_column(String, default=None)
    notes: Mapped[str | None] = mapped_column(Text, default=None)
    no_split: Mapped[bool] = mapped_column(default=False)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow
    )


class AlbumAnnotation(Base):
    """Non-derivable album facts keyed by its library-relative directory."""

    __tablename__ = "album_annotation"
    album_key: Mapped[str] = mapped_column(String, primary_key=True)
    albumartist: Mapped[str] = mapped_column(String)
    album: Mapped[str] = mapped_column(String)
    edition: Mapped[str | None] = mapped_column(String, default=None)
    catalog_number: Mapped[str | None] = mapped_column(String, default=None)
    purchased_at: Mapped[str | None] = mapped_column(String, default=None)
    notes: Mapped[str | None] = mapped_column(Text, default=None)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow
    )

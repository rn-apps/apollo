"""Apple tables: statistics cached from a Music.app export."""

from __future__ import annotations

from datetime import datetime

from rn_forge.sqlalchemy import Base, UTCDateTime
from sqlalchemy import Float, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from apollo_api.platform.models import utcnow


class AppleStat(Base):
    """Listening statistics imported from a read-only Music.app XML export.

    A **cache of a repeatable external read**, not a fact Apollo owns: Apollo
    never increments a play count and never writes back to Music.app. Deleting
    ``apollo.db`` and re-importing the same export reproduces every row, which is
    what keeps this inside the Release-1 rebuild boundary. ``source_path`` and
    ``imported_at`` exist so the UI can always say where a number came from.
    """

    __tablename__ = "apple_stat"
    path: Mapped[str] = mapped_column(Text, primary_key=True)
    persistent_id: Mapped[str | None] = mapped_column(String(32), default=None)
    play_count: Mapped[int] = mapped_column(Integer, default=0)
    last_played: Mapped[str | None] = mapped_column(String(40), default=None)
    rating: Mapped[int | None] = mapped_column(Integer, default=None)
    loved: Mapped[bool] = mapped_column(default=False)
    skip_count: Mapped[int] = mapped_column(Integer, default=0)
    date_added: Mapped[str | None] = mapped_column(String(40), default=None)
    source_path: Mapped[str] = mapped_column(Text)
    source_mtime: Mapped[float | None] = mapped_column(Float, default=None)
    imported_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)

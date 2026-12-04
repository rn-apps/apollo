"""Validation tables: cached results of per-track checks."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from rn_forge.sqlalchemy import Base, UTCDateTime
from sqlalchemy import JSON, Float, Integer, Text
from sqlalchemy.orm import Mapped, mapped_column

from apollo_api.platform.models import utcnow


class TrackCheck(Base):
    """Cached validation result for one indexed track.

    This is a **cache**, never a source of truth: every column is reproduced
    exactly by re-running the checks against the file on disk. ``path`` and
    ``mtime`` together form the invalidation key — a row whose file has moved or
    changed is stale and must be recomputed before it is trusted.
    """

    __tablename__ = "track_check"
    item_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    path: Mapped[str] = mapped_column(Text, index=True)
    mtime: Mapped[float | None] = mapped_column(Float, default=None)
    failed_checks: Mapped[list[Any]] = mapped_column(JSON, default=list)
    check: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    quality_error: Mapped[str | None] = mapped_column(Text, default=None)
    checked_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow
    )

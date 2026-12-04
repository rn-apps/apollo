"""Platform tables: jobs, their logs, the audit trail and settings."""

from __future__ import annotations

import enum
import uuid
from datetime import UTC, datetime
from enum import StrEnum
from typing import Any

from rn_forge.sqlalchemy import Base, UTCDateTime
from sqlalchemy import JSON, Enum, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column


def utcnow() -> datetime:
    """Return a timezone-aware UTC timestamp for model defaults."""
    return datetime.now(UTC)


def new_id() -> str:
    """Return a compact random local-database identifier."""
    return uuid.uuid4().hex


def enum_column(kind: type[StrEnum]) -> Enum:
    """A VARCHAR(32) column holding a StrEnum's values, with no CHECK constraint."""

    def values(_: type[enum.Enum]) -> list[str]:
        return [member.value for member in kind]

    return Enum(
        kind,
        native_enum=False,
        create_constraint=False,
        length=32,
        values_callable=values,
    )


class JobState(enum.StrEnum):
    """Persistent lifecycle states for background work."""

    PENDING = "pending"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"


class JobType(enum.StrEnum):
    """Supported long-running operation categories."""

    SCAN = "scan"
    RELOCATE = "relocate"
    BULK_EDIT = "bulk_edit"
    DOWNLOAD = "download"
    REPLACE = "replace"
    APPLE_SYNC = "apple_sync"
    INTAKE = "intake"
    ARTWORK = "artwork"
    CHECK = "check"
    APPLE_STATS = "apple_stats"
    TRIM = "trim"


class Job(Base):
    """Durable work request, progress, outcome, and timing."""

    __tablename__ = "job"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    type: Mapped[JobType] = mapped_column(enum_column(JobType), index=True)
    state: Mapped[JobState] = mapped_column(
        enum_column(JobState), default=JobState.PENDING, index=True
    )
    payload: Mapped[dict[str, Any]] = mapped_column(JSON)
    result: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    error: Mapped[str | None] = mapped_column(Text)
    progress: Mapped[int] = mapped_column(Integer, default=0)
    progress_note: Mapped[str | None] = mapped_column(String(300))
    cancel_requested: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, index=True
    )
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime())


class JobLog(Base):
    """User-visible event associated with one durable job."""

    __tablename__ = "job_log"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    job_id: Mapped[str] = mapped_column(
        ForeignKey("job.id", ondelete="CASCADE"), index=True
    )
    ts: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    level: Mapped[str] = mapped_column(String(10))
    message: Mapped[str] = mapped_column(Text)


class AuditOp(enum.StrEnum):
    """Mutation categories with operation-specific undo behavior."""

    TAG_WRITE = "tag_write"
    FILE_MOVE = "file_move"
    FILE_REPLACE = "file_replace"
    ITEM_ADD = "item_add"
    ITEM_REMOVE = "item_remove"
    INBOX_PROMOTE = "inbox_promote"
    #: An outward push to another application (a Music.app playlist). Recorded so
    #: it is reviewable in History; not undoable from Apollo, because the change
    #: lives in the other application.
    EXPORT = "export"
    #: Apollo playlist membership replaced wholesale — currently only by an Apple
    #: import, which is authoritative on conflict by the owner's decision. The
    #: previous membership is in ``tags_before`` so the overwrite is reversible.
    PLAYLIST_WRITE = "playlist_write"


class AuditEntry(Base):
    """Before/after mutation record forming the undo backbone."""

    __tablename__ = "audit_entry"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    batch_id: Mapped[str] = mapped_column(String(32), index=True)
    op: Mapped[AuditOp] = mapped_column(enum_column(AuditOp), index=True)
    item_id: Mapped[int | None] = mapped_column(Integer, index=True)
    job_id: Mapped[str | None] = mapped_column(String(32), index=True)
    path_before: Mapped[str | None] = mapped_column(Text)
    path_after: Mapped[str | None] = mapped_column(Text)
    tags_before: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    tags_after: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    backup_path: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, index=True
    )
    undone_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    undo_error: Mapped[str | None] = mapped_column(Text)


class Setting(Base):
    """Small JSON-valued setting persisted outside environment config."""

    __tablename__ = "setting"
    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    value: Mapped[dict[str, Any]] = mapped_column(JSON)

"""Platform tables: the audit trail and settings, plus the kit's job tables."""

from __future__ import annotations

import enum
import uuid
from datetime import UTC, datetime
from enum import StrEnum
from typing import Any, Final

from rn_forge.sqlalchemy import Base, UTCDateTime
from rn_forge.sqlalchemy.jobs import Job, JobLog
from sqlalchemy import JSON, Enum, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

#: The kit's job tables, imported so they register on `Base.metadata`.
_KIT_TABLES: Final = (Job, JobLog)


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
    #: One artist or album annotation row replaced; both rows are recorded whole.
    ANNOTATION_WRITE = "annotation_write"
    #: Old history and its backups deleted; not undoable.
    PRUNE = "prune"
    #: Unreferenced trash files deleted; not undoable.
    EMPTY_TRASH = "empty_trash"


class AuditState(enum.StrEnum):
    """Where an audited act stands: committed before, then done or failed."""

    PENDING = "pending"
    DONE = "done"
    FAILED = "failed"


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
    state: Mapped[AuditState] = mapped_column(
        enum_column(AuditState),
        default=AuditState.PENDING,
        server_default=AuditState.PENDING.value,
    )
    error: Mapped[str | None] = mapped_column(Text)
    #: The entry this one reverses, on an undo batch's entries (S1.8.2).
    reverts_id: Mapped[str | None] = mapped_column(String(32), index=True)


class Setting(Base):
    """Small JSON-valued setting persisted outside environment config."""

    __tablename__ = "setting"
    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    value: Mapped[dict[str, Any]] = mapped_column(JSON)

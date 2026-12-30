"""Baseline: apollo's ten tables.

Revision ID: 0001
Revises:
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from rn_forge.sqlalchemy import UTCDateTime

revision: str = "0001"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_JOB_TYPES = (
    "scan",
    "relocate",
    "bulk_edit",
    "download",
    "replace",
    "apple_sync",
    "intake",
    "artwork",
    "check",
    "apple_stats",
    "trim",
)
_JOB_STATES = ("pending", "running", "succeeded", "failed", "cancelled")
_AUDIT_OPS = (
    "tag_write",
    "file_move",
    "file_replace",
    "item_add",
    "item_remove",
    "inbox_promote",
    "export",
    "playlist_write",
)
_PLAYLIST_KINDS = ("static", "smart")
_ARTIST_TYPES = ("solo", "duo", "band", "troupe", "orchestra", "unknown")


def _enum(values: tuple[str, ...], name: str) -> sa.Enum:
    return sa.Enum(
        *values, name=name, native_enum=False, create_constraint=False, length=32
    )


def upgrade() -> None:
    """Create every table, parents before children."""
    op.create_table(
        "job",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("type", _enum(_JOB_TYPES, "jobtype"), nullable=False),
        sa.Column("state", _enum(_JOB_STATES, "jobstate"), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("result", sa.JSON(), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("progress", sa.Integer(), nullable=False),
        sa.Column("progress_note", sa.String(length=300), nullable=True),
        sa.Column("cancel_requested", sa.Integer(), nullable=False),
        sa.Column("created_at", UTCDateTime(), nullable=False),
        sa.Column("started_at", UTCDateTime(), nullable=True),
        sa.Column("finished_at", UTCDateTime(), nullable=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_job")),
    )
    op.create_index(op.f("ix_job_type"), "job", ["type"])
    op.create_index(op.f("ix_job_state"), "job", ["state"])
    op.create_index(op.f("ix_job_created_at"), "job", ["created_at"])

    op.create_table(
        "job_log",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("job_id", sa.String(length=32), nullable=False),
        sa.Column("ts", UTCDateTime(), nullable=False),
        sa.Column("level", sa.String(length=10), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["job_id"],
            ["job.id"],
            name=op.f("fk_job_log_job_id_job"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_job_log")),
    )
    op.create_index(op.f("ix_job_log_job_id"), "job_log", ["job_id"])

    op.create_table(
        "audit_entry",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("batch_id", sa.String(length=32), nullable=False),
        sa.Column("op", _enum(_AUDIT_OPS, "auditop"), nullable=False),
        sa.Column("item_id", sa.Integer(), nullable=True),
        sa.Column("job_id", sa.String(length=32), nullable=True),
        sa.Column("path_before", sa.Text(), nullable=True),
        sa.Column("path_after", sa.Text(), nullable=True),
        sa.Column("tags_before", sa.JSON(), nullable=True),
        sa.Column("tags_after", sa.JSON(), nullable=True),
        sa.Column("backup_path", sa.Text(), nullable=True),
        sa.Column("created_at", UTCDateTime(), nullable=False),
        sa.Column("undone_at", UTCDateTime(), nullable=True),
        sa.Column("undo_error", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_audit_entry")),
    )
    op.create_index(op.f("ix_audit_entry_batch_id"), "audit_entry", ["batch_id"])
    op.create_index(op.f("ix_audit_entry_op"), "audit_entry", ["op"])
    op.create_index(op.f("ix_audit_entry_item_id"), "audit_entry", ["item_id"])
    op.create_index(op.f("ix_audit_entry_job_id"), "audit_entry", ["job_id"])
    op.create_index(op.f("ix_audit_entry_created_at"), "audit_entry", ["created_at"])

    op.create_table(
        "setting",
        sa.Column("key", sa.String(length=100), nullable=False),
        sa.Column("value", sa.JSON(), nullable=False),
        sa.PrimaryKeyConstraint("key", name=op.f("pk_setting")),
    )

    op.create_table(
        "playlist",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("kind", _enum(_PLAYLIST_KINDS, "playlistkind"), nullable=False),
        sa.Column("query", sa.Text(), nullable=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("export_path", sa.Text(), nullable=True),
        sa.Column("apple_persistent_id", sa.String(length=32), nullable=True),
        sa.Column("apple_imported_at", UTCDateTime(), nullable=True),
        sa.Column("created_at", UTCDateTime(), nullable=False),
        sa.Column("updated_at", UTCDateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_playlist")),
        sa.UniqueConstraint("name", name=op.f("uq_playlist_name")),
        sa.UniqueConstraint(
            "apple_persistent_id", name=op.f("uq_playlist_apple_persistent_id")
        ),
    )

    op.create_table(
        "playlist_track",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("playlist_id", sa.String(length=32), nullable=False),
        sa.Column("item_id", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["playlist_id"],
            ["playlist.id"],
            name=op.f("fk_playlist_track_playlist_id_playlist"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_playlist_track")),
        sa.UniqueConstraint(
            "playlist_id", "item_id", name=op.f("uq_playlist_track_playlist_id")
        ),
    )
    op.create_index(
        op.f("ix_playlist_track_playlist_id"), "playlist_track", ["playlist_id"]
    )
    op.create_index(op.f("ix_playlist_track_item_id"), "playlist_track", ["item_id"])

    op.create_table(
        "artist_annotation",
        sa.Column("key", sa.String(), nullable=False),
        sa.Column("display_name", sa.String(), nullable=False),
        sa.Column("artist_type", _enum(_ARTIST_TYPES, "artisttype"), nullable=False),
        sa.Column("sort_name", sa.String(), nullable=True),
        sa.Column("born", sa.String(), nullable=True),
        sa.Column("died", sa.String(), nullable=True),
        sa.Column("country", sa.String(), nullable=True),
        sa.Column("mb_artistid", sa.String(), nullable=True),
        sa.Column("avatar_path", sa.String(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("no_split", sa.Boolean(), nullable=False),
        sa.Column("updated_at", UTCDateTime(), nullable=False),
        sa.PrimaryKeyConstraint("key", name=op.f("pk_artist_annotation")),
    )

    op.create_table(
        "album_annotation",
        sa.Column("album_key", sa.String(), nullable=False),
        sa.Column("albumartist", sa.String(), nullable=False),
        sa.Column("album", sa.String(), nullable=False),
        sa.Column("edition", sa.String(), nullable=True),
        sa.Column("catalog_number", sa.String(), nullable=True),
        sa.Column("purchased_at", sa.String(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("updated_at", UTCDateTime(), nullable=False),
        sa.PrimaryKeyConstraint("album_key", name=op.f("pk_album_annotation")),
    )

    op.create_table(
        "track_check",
        sa.Column("item_id", sa.Integer(), nullable=False),
        sa.Column("path", sa.Text(), nullable=False),
        sa.Column("mtime", sa.Float(), nullable=True),
        sa.Column("failed_checks", sa.JSON(), nullable=False),
        sa.Column("check", sa.JSON(), nullable=False),
        sa.Column("quality_error", sa.Text(), nullable=True),
        sa.Column("checked_at", UTCDateTime(), nullable=False),
        sa.PrimaryKeyConstraint("item_id", name=op.f("pk_track_check")),
    )
    op.create_index(op.f("ix_track_check_path"), "track_check", ["path"])

    op.create_table(
        "apple_stat",
        sa.Column("path", sa.Text(), nullable=False),
        sa.Column("persistent_id", sa.String(length=32), nullable=True),
        sa.Column("play_count", sa.Integer(), nullable=False),
        sa.Column("last_played", sa.String(length=40), nullable=True),
        sa.Column("rating", sa.Integer(), nullable=True),
        sa.Column("loved", sa.Boolean(), nullable=False),
        sa.Column("skip_count", sa.Integer(), nullable=False),
        sa.Column("date_added", sa.String(length=40), nullable=True),
        sa.Column("source_path", sa.Text(), nullable=False),
        sa.Column("source_mtime", sa.Float(), nullable=True),
        sa.Column("imported_at", UTCDateTime(), nullable=False),
        sa.PrimaryKeyConstraint("path", name=op.f("pk_apple_stat")),
    )


def downgrade() -> None:
    """Drop every table, children before parents."""
    for table in (
        "apple_stat",
        "track_check",
        "album_annotation",
        "artist_annotation",
        "playlist_track",
        "playlist",
        "setting",
        "audit_entry",
        "job_log",
        "job",
    ):
        op.drop_table(table)

"""Audit entry state, error and reverts_id.

Revision ID: 0003
Revises: 0002
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: str | Sequence[str] | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add the audit state, its error text and the reverted entry's id."""
    with op.batch_alter_table("audit_entry") as batch:
        batch.add_column(
            sa.Column(
                "state",
                sa.Enum(
                    "pending",
                    "done",
                    "failed",
                    name="auditstate",
                    native_enum=False,
                    create_constraint=False,
                    length=32,
                ),
                nullable=False,
                server_default="pending",
            )
        )
        batch.add_column(sa.Column("error", sa.Text(), nullable=True))
        batch.add_column(sa.Column("reverts_id", sa.String(length=32), nullable=True))
        batch.create_index(op.f("ix_audit_entry_reverts_id"), ["reverts_id"])


def downgrade() -> None:
    """Drop the audit state columns."""
    with op.batch_alter_table("audit_entry") as batch:
        batch.drop_index(op.f("ix_audit_entry_reverts_id"))
        batch.drop_column("reverts_id")
        batch.drop_column("error")
        batch.drop_column("state")

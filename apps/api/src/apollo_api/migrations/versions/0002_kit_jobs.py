"""Job table on the kit's column types.

Revision ID: 0002
Revises: 0001
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002"
down_revision: str | Sequence[str] | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Widen `job.type` and make `job.cancel_requested` a boolean."""
    with op.batch_alter_table("job") as batch:
        batch.alter_column(
            "type",
            existing_type=sa.String(length=32),
            type_=sa.String(length=64),
            existing_nullable=False,
        )
        batch.alter_column(
            "cancel_requested",
            existing_type=sa.Integer(),
            type_=sa.Boolean(),
            existing_nullable=False,
        )


def downgrade() -> None:
    """Restore the baseline column types."""
    with op.batch_alter_table("job") as batch:
        batch.alter_column(
            "cancel_requested",
            existing_type=sa.Boolean(),
            type_=sa.Integer(),
            existing_nullable=False,
        )
        batch.alter_column(
            "type",
            existing_type=sa.String(length=64),
            type_=sa.String(length=32),
            existing_nullable=False,
        )

"""Drop artist_annotation.mb_artistid, which beets stores from the file.

Revision ID: 0004
Revises: 0003
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004"
down_revision: str | Sequence[str] | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Drop the MusicBrainz artist id."""
    with op.batch_alter_table("artist_annotation") as batch:
        batch.drop_column("mb_artistid")


def downgrade() -> None:
    """Add the MusicBrainz artist id back, empty."""
    with op.batch_alter_table("artist_annotation") as batch:
        batch.add_column(sa.Column("mb_artistid", sa.String(), nullable=True))

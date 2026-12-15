"""Add media story groups

Revision ID: 003_media_groups
Revises: 002_media_hashes
Create Date: 2026-12-13
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "003_media_groups"
down_revision: Union[str, None] = "002_media_hashes"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "media_groups",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "created_at",
            sa.DateTime(),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP"),
        ),
    )
    op.create_table(
        "media_group_items",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("group_id", sa.Integer(), nullable=False),
        sa.Column("media_id", sa.Integer(), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["group_id"], ["media_groups.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["media_id"], ["media_items.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("group_id", "media_id", name="uq_media_group_item"),
    )
    op.create_index("ix_media_group_items_group_id", "media_group_items", ["group_id"])
    op.create_index("ix_media_group_items_media_id", "media_group_items", ["media_id"])


def downgrade() -> None:
    op.drop_index("ix_media_group_items_media_id", table_name="media_group_items")
    op.drop_index("ix_media_group_items_group_id", table_name="media_group_items")
    op.drop_table("media_group_items")
    op.drop_table("media_groups")

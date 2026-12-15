"""Add editable collection names."""

from alembic import op
import sqlalchemy as sa

revision = "004_media_group_name"
down_revision = "003_media_groups"


def upgrade() -> None:
    if "name" not in {column["name"] for column in sa.inspect(op.get_bind()).get_columns("media_groups")}:
        op.add_column("media_groups", sa.Column("name", sa.String(120), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("media_groups") as batch:
        batch.drop_column("name")

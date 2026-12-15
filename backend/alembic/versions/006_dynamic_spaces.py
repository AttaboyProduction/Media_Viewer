"""Add tag rules to Viewer Spaces."""

from alembic import op
import sqlalchemy as sa

revision = "006_dynamic_spaces"
down_revision = "005_content_groups"


def upgrade() -> None:
    columns = sa.inspect(op.get_bind()).get_columns("content_groups")
    if "dynamic_rule" not in {column["name"] for column in columns}:
        op.add_column("content_groups", sa.Column("dynamic_rule", sa.JSON(none_as_null=True)))


def downgrade() -> None:
    with op.batch_alter_table("content_groups") as batch:
        batch.drop_column("dynamic_rule")

"""Add Viewer spaces and their media memberships."""

from alembic import op
import sqlalchemy as sa

revision = "005_content_groups"
down_revision = "004_media_group_name"


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table("content_groups"):
        op.create_table(
            "content_groups",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("name", sa.String(100), nullable=False, unique=True),
            sa.Column("use_all_tags", sa.Boolean, nullable=False, server_default=sa.text("0")),
            sa.Column("hidden", sa.Boolean, nullable=False, server_default=sa.text("0")),
            sqlite_autoincrement=True,
        )
    elif "hidden" not in {col["name"] for col in inspector.get_columns("content_groups")}:
        op.add_column("content_groups", sa.Column("hidden", sa.Boolean, nullable=False, server_default=sa.text("0")))
    if not inspector.has_table("content_group_memberships"):
        op.create_table(
            "content_group_memberships",
            sa.Column("media_id", sa.Integer, sa.ForeignKey("media_items.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("group_id", sa.Integer, sa.ForeignKey("content_groups.id", ondelete="CASCADE"), primary_key=True),
        )
        op.create_index("ix_content_group_memberships_group_id", "content_group_memberships", ["group_id"])
    if "content_group_id" in {col["name"] for col in inspector.get_columns("media_items")}:
        op.execute(sa.text("""
            INSERT OR IGNORE INTO content_group_memberships (media_id, group_id)
            SELECT media_items.id, content_groups.id
            FROM media_items JOIN content_groups ON content_groups.id = media_items.content_group_id
        """))
        op.execute(sa.text("UPDATE media_items SET content_group_id = NULL WHERE content_group_id IS NOT NULL"))


def downgrade() -> None:
    if "content_group_id" in {col["name"] for col in sa.inspect(op.get_bind()).get_columns("media_items")}:
        op.drop_index("ix_media_items_content_group_id", table_name="media_items", if_exists=True)
        with op.batch_alter_table("media_items") as batch:
            batch.drop_column("content_group_id")
    op.drop_table("content_group_memberships")
    op.drop_table("content_groups")

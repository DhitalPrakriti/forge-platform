"""Workspace-scoped MCP connections."""

import sqlalchemy as sa
from alembic import op

revision = "0011_mcp_integrations"
down_revision = "0010_reviewer_accounts"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "mcp_integrations",
        sa.Column(
            "organization_id", sa.Uuid(), sa.ForeignKey("organizations.id"), primary_key=True
        ),
        sa.Column("server", sa.String(32), primary_key=True),
        sa.Column("revision", sa.Uuid(), nullable=False),
        sa.Column("encrypted_token", sa.Text(), nullable=True),
    )


def downgrade():
    op.drop_table("mcp_integrations")

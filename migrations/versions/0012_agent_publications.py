"""Publish a specific agent version for customer chat."""

import sqlalchemy as sa
from alembic import op

revision = "0012_agent_publications"
down_revision = "0011_mcp_integrations"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "agent_publications",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("agent_version_id", sa.Uuid(), sa.ForeignKey("agent_versions.id"), unique=True),
        sa.Column("title", sa.String(80), nullable=False),
        sa.Column("active", sa.Boolean(), server_default=sa.true(), nullable=False),
    )


def downgrade():
    op.drop_table("agent_publications")

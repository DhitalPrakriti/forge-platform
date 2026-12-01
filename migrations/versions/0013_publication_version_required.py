"""Require every publication to reference an agent version."""

import sqlalchemy as sa
from alembic import op

revision = "0013_publication_version_required"
down_revision = "0012_agent_publications"
branch_labels = None
depends_on = None


def upgrade():
    op.alter_column(
        "agent_publications", "agent_version_id", existing_type=sa.Uuid(), nullable=False
    )


def downgrade():
    op.alter_column(
        "agent_publications", "agent_version_id", existing_type=sa.Uuid(), nullable=True
    )

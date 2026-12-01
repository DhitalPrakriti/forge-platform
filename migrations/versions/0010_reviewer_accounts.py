"""Persistent, workspace-scoped reviewer accounts and one-use enrollment invitations."""

import sqlalchemy as sa
from alembic import op

revision = "0010_reviewer_accounts"
down_revision = "0009_knowledge"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "reviewer_accounts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "organization_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id"),
            nullable=False,
            unique=True,
        ),
        sa.Column("username", sa.String(80), nullable=False),
        sa.Column("password_hash", sa.String(256), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_table(
        "reviewer_invitations",
        sa.Column("token_hash", sa.String(64), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), sa.ForeignKey("organizations.id"), nullable=False),
        sa.Column("reviewer_id", sa.Uuid(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index(
        "ix_reviewer_invitations_organization_id", "reviewer_invitations", ["organization_id"]
    )


def downgrade():
    op.drop_table("reviewer_invitations")
    op.drop_table("reviewer_accounts")

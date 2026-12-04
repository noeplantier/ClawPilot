"""draft_jobs.program: the program a person chose for an AI draft (SEO, redesign, creation, application)

Revision ID: 20261204_01
Revises: 20261123_01
Create Date: 2026-12-04
"""

import sqlalchemy as sa

from alembic import op

revision = "20261204_01"
down_revision = "20261123_01"
branch_labels = None
depends_on = None

KINDS = "'refonte_maintenance','creation','seo_geo','application'"


def upgrade() -> None:
    op.add_column("draft_jobs", sa.Column("program", sa.String(), nullable=True))
    # short name: the naming convention adds ck_draft_jobs_ (CLAUDE.md); Alembic does not detect CHECK changes
    op.create_check_constraint("program", "draft_jobs", f"program IS NULL OR program IN ({KINDS})")


def downgrade() -> None:
    op.drop_constraint("program", "draft_jobs", type_="check")  # short name here too: the convention prefixes it
    op.drop_column("draft_jobs", "program")

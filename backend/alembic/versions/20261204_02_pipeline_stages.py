"""leads.stage: the sales pipeline NEW → QUALIFIED → CONTACTED → REPLIED → MEETING → PROPOSAL → WON / LOST

"engaged" (a conversation started) becomes "replied": same meaning, no lead loses its place.

Revision ID: 20261204_02
Revises: 20261204_01
Create Date: 2026-12-04
"""

from alembic import op

revision = "20261204_02"
down_revision = "20261204_01"
branch_labels = None
depends_on = None

NEW = "stage IN ('new','qualified','contacted','replied','meeting','proposal','won','lost')"
OLD = "stage IN ('new','contacted','engaged','qualified','won','lost')"


def upgrade() -> None:
    # short names: the naming convention adds ck_leads_ (CLAUDE.md); Alembic does not detect CHECK changes
    op.drop_constraint("stage", "leads", type_="check")
    op.execute("UPDATE leads SET stage = 'replied' WHERE stage = 'engaged'")
    op.create_check_constraint("stage", "leads", NEW)


def downgrade() -> None:
    op.drop_constraint("stage", "leads", type_="check")
    op.execute("UPDATE leads SET stage = 'engaged' WHERE stage = 'replied'")
    op.execute("UPDATE leads SET stage = 'qualified' WHERE stage IN ('meeting', 'proposal')")  # the closest older stage
    op.create_check_constraint("stage", "leads", OLD)

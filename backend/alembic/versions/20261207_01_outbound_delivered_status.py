"""outbound_messages & outbound_events: add 'delivered', 'delivery_delayed', 'opened', 'clicked'

Revision ID: 20261207_01
Revises: 20261123_01
Create Date: 2026-12-07 19:07:00.000000
"""

from typing import Sequence, Union

from alembic import op

revision: str = "20261207_01"
down_revision: Union[str, Sequence[str], None] = "20261123_01"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_constraint(op.f("ck_outbound_messages_status"), "outbound_messages", type_="check")
    op.create_check_constraint(
        "status", "outbound_messages", "status IN ('sending','sent','delivered','failed','bounced','replied')"
    )
    op.drop_constraint(op.f("ck_outbound_events_event_type"), "outbound_events", type_="check")
    op.create_check_constraint(
        "event_type",
        "outbound_events",
        "event_type IN ('sent','delivered','delivery_delayed','opened','clicked','failed','bounced','replied','opted_out')",
    )


def downgrade() -> None:
    op.execute("UPDATE outbound_messages SET status = 'sent' WHERE status = 'delivered'")
    op.drop_constraint(op.f("ck_outbound_messages_status"), "outbound_messages", type_="check")
    op.create_check_constraint("status", "outbound_messages", "status IN ('sending','sent','failed','bounced','replied')")
    op.execute(
        "DELETE FROM outbound_events WHERE event_type IN ('delivered','delivery_delayed','opened','clicked')"
    )
    op.drop_constraint(op.f("ck_outbound_events_event_type"), "outbound_events", type_="check")
    op.create_check_constraint(
        "event_type", "outbound_events", "event_type IN ('sent','failed','bounced','replied','opted_out')"
    )

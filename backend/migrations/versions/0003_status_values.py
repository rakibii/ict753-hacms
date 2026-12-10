"""The arrived (checked-in) appointment status.

Runs database/migrations/003_status_values.sql.

Revision ID: 0003
Revises: 0002
"""
from alembic import op

from app.migrate import run_sql_file

revision = "0003"
down_revision = '0002'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file(op, "003_status_values.sql")


def downgrade() -> None:
    raise NotImplementedError("Migrations go forward only; restore a backup to go back.")

"""KPI views, first version.

Runs database/migrations/002_kpi_views.sql.

Revision ID: 0002
Revises: 0001
"""
from alembic import op

from app.migrate import run_sql_file

revision = "0002"
down_revision = '0001'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file(op, "002_kpi_views.sql")


def downgrade() -> None:
    raise NotImplementedError("Migrations go forward only; restore a backup to go back.")

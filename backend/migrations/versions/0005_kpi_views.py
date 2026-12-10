"""KPI and reporting views, version 2.

Runs database/migrations/005_kpi_views.sql.

Revision ID: 0005
Revises: 0004
"""
from alembic import op

from app.migrate import run_sql_file

revision = "0005"
down_revision = '0004'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file(op, "005_kpi_views.sql")


def downgrade() -> None:
    raise NotImplementedError("Migrations go forward only; restore a backup to go back.")

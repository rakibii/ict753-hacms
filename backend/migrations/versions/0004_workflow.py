"""Workflow tables for the 28 screens.

Runs database/migrations/004_workflow.sql.

Revision ID: 0004
Revises: 0003
"""
from alembic import op

from app.migrate import run_sql_file

revision = "0004"
down_revision = '0003'
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file(op, "004_workflow.sql")


def downgrade() -> None:
    raise NotImplementedError("Migrations go forward only; restore a backup to go back.")

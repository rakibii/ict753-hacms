"""Initial schema: clinics, providers, appointments, attendance, reminders, users, audit.

Runs database/migrations/001_initial_schema.sql.

Revision ID: 0001
Revises: 
"""
from alembic import op

from app.migrate import run_sql_file

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    run_sql_file(op, "001_initial_schema.sql")


def downgrade() -> None:
    raise NotImplementedError("Migrations go forward only; restore a backup to go back.")

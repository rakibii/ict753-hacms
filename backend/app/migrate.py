"""Schema migrations: the SQL files in database/migrations/, applied in order by Alembic.

The SQL files stay the source of truth, so they read like the rest of the design documents
and can also be run by hand with psql. Alembic records which have run (table alembic_version).
"""
from __future__ import annotations

import os
import re
from pathlib import Path

from .config import BACKEND_DIR, REPO_DIR

SQL_DIR = Path(os.environ.get("HACMS_SQL_DIR", REPO_DIR / "database" / "migrations"))
_TRANSACTION = re.compile(r"^\s*(BEGIN|COMMIT)\s*;\s*$", re.IGNORECASE | re.MULTILINE)


def run_sql_file(op, name: str) -> None:
    """Run one migration file inside Alembic's transaction (its own BEGIN/COMMIT are dropped)."""
    sql = _TRANSACTION.sub("", (SQL_DIR / name).read_text(encoding="utf-8"))
    # The driver's own cursor with no parameters, so "%" in the SQL is not read as a placeholder.
    with op.get_bind().connection.dbapi_connection.cursor() as cur:
        cur.execute(sql)


def upgrade(connection=None) -> None:
    """Bring the database to the latest schema."""
    from alembic import command
    from alembic.config import Config

    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    if connection is not None:
        config.attributes["connection"] = connection
    command.upgrade(config, "head")

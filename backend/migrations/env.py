"""Alembic environment: each SQL migration runs in its own transaction."""
from __future__ import annotations

from alembic import context
from sqlalchemy import create_engine, pool

from app.config import get_settings


def run_migrations() -> None:
    url = context.config.attributes.get("database_url") or get_settings().database_url
    connectable = context.config.attributes.get("connection")
    if connectable is not None:
        context.configure(connection=connectable, transaction_per_migration=True)
        with context.begin_transaction():
            context.run_migrations()
        return
    engine = create_engine(url, poolclass=pool.NullPool)
    with engine.connect() as connection:
        context.configure(connection=connection, transaction_per_migration=True)
        with context.begin_transaction():
            context.run_migrations()
    engine.dispose()


if context.is_offline_mode():
    raise SystemExit("Offline mode is not supported: the migrations are plain SQL files in database/migrations/.")
run_migrations()

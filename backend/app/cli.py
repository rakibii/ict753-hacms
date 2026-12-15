"""Command-line tasks.

    python -m app.cli migrate            bring the database to the latest schema
    python -m app.cli seed               replace all data with fresh synthetic data around today
    python -m app.cli seed --if-empty    seed only when there is no data yet
    python -m app.cli seed --if-stale    seed when empty or when the data was generated on another day
    python -m app.cli setup              migrate, then seed if empty (what the launchers run)
"""
from __future__ import annotations

import argparse
import logging
import sys

from sqlalchemy import text

from . import clock
from .config import get_settings
from .db import engine, row


def _meta(key: str) -> str | None:
    with engine().connect() as conn:
        exists = conn.execute(text("SELECT to_regclass('public.app_meta') IS NOT NULL")).scalar()
        if not exists:
            return None
        found = row(conn, "SELECT value FROM app_meta WHERE key = :key", key=key)
        return found["value"] if found else None


def seeded_for() -> str | None:
    return _meta("seededFor")


def needs_seed(if_empty: bool, if_stale: bool) -> bool:
    if not (if_empty or if_stale):
        return True
    anchor = seeded_for()
    if anchor is None:
        return True
    if if_stale:
        from .seed.data import GENERATOR

        # Stale: generated on another day, or loaded by another build of HACMS.
        today = clock.day_key(clock.now(), clock.zone(get_settings().timezone))
        return anchor != today or _meta("generator") != GENERATOR
    return False


def seed(if_empty: bool = False, if_stale: bool = False) -> dict | None:
    from .seed.load import reseed

    if not needs_seed(if_empty, if_stale):
        return None
    with engine().begin() as conn:
        return reseed(conn)


def migrate() -> None:
    from .migrate import upgrade

    upgrade()


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    for noisy in ("alembic.runtime.plugins", "alembic.runtime.migration"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    parser = argparse.ArgumentParser(prog="python -m app.cli", description="HACMS database tasks")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("migrate", help="apply the SQL migrations")
    seed_cmd = sub.add_parser("seed", help="load the synthetic dataset")
    seed_cmd.add_argument("--if-empty", action="store_true")
    seed_cmd.add_argument("--if-stale", action="store_true")
    setup_cmd = sub.add_parser("setup", help="migrate, then seed if there is no data")
    setup_cmd.add_argument("--if-stale", action="store_true", help="also reseed data generated on another day")
    args = parser.parse_args(argv)

    settings = get_settings()
    clock.configure(settings.demo_now, settings.timezone)
    if args.command in ("migrate", "setup"):
        migrate()
        print("Schema is up to date (migrations 001 to 005).")
    if args.command in ("seed", "setup"):
        if_empty = args.command == "setup" or getattr(args, "if_empty", False)
        counts = seed(if_empty=if_empty, if_stale=getattr(args, "if_stale", False))
        if counts is None:
            print(f"Data already present (generated for {seeded_for()}); nothing to do.")
        else:
            print("Synthetic data loaded: " + ", ".join(f"{k} {v:,}" for k, v in counts.items() if k != "seconds")
                  + f" ({counts['seconds']} s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Settings, read from the environment (NFR-9: secrets live in environment variables).

A `.env` file in the repository root or in backend/ is read first if present; variables
already set in the environment win. See `.env.example` in the repository root.
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_DIR = BACKEND_DIR.parent


def _load_dotenv() -> None:
    for path in (REPO_DIR / ".env", BACKEND_DIR / ".env"):
        if not path.is_file():
            continue
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            value = value.strip()
            if value[:1] in ('"', "'") and value[1:].find(value[0]) >= 0:
                value = value[1:1 + value[1:].find(value[0])]  # quoted: take what is inside the quotes
            else:
                value = value.split(" #", 1)[0].split("\t#", 1)[0].strip()  # drop an inline comment
            os.environ.setdefault(key.strip(), value)


def _flag(name: str, default: bool) -> bool:
    value = os.environ.get(name)
    if value is None or value == "":
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _database_url(raw: str) -> str:
    # SQLAlchemy needs the driver named; accept the plain libpq form too.
    if raw.startswith("postgres://"):
        raw = "postgresql://" + raw[len("postgres://"):]
    if raw.startswith("postgresql://"):
        raw = "postgresql+psycopg://" + raw[len("postgresql://"):]
    return raw


@dataclass(frozen=True)
class Settings:
    database_url: str
    secret_key: str
    timezone: str = "Australia/Sydney"
    demo_now: str | None = None
    demo_tools: bool = True
    seed_on_start: bool = False
    reseed_if_stale: bool = False
    migrate_on_start: bool = False
    reminder_tick_seconds: int = 60
    cors_origins: list[str] = field(default_factory=list)


@lru_cache
def get_settings() -> Settings:
    _load_dotenv()
    secret = os.environ.get("API_SECRET_KEY", "")
    if not secret or secret == "change-me":
        raise RuntimeError(
            "API_SECRET_KEY is not set (or is still 'change-me'); refusing to start. "
            "Set it to a long random value, for example: openssl rand -hex 32")
    origins = os.environ.get("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
    return Settings(
        database_url=_database_url(os.environ.get("DATABASE_URL", "postgresql://hacms:hacms@localhost:5432/hacms")),
        secret_key=secret,
        timezone=os.environ.get("HACMS_TIMEZONE", "Australia/Sydney"),
        demo_now=os.environ.get("HACMS_DEMO_NOW") or None,
        demo_tools=_flag("HACMS_DEMO_TOOLS", True),
        seed_on_start=_flag("HACMS_SEED_ON_START", False),
        reseed_if_stale=_flag("HACMS_RESEED_IF_STALE", False),
        migrate_on_start=_flag("HACMS_MIGRATE_ON_START", False),
        reminder_tick_seconds=int(os.environ.get("HACMS_REMINDER_TICK_SECONDS", "60")),
        cors_origins=[o.strip() for o in origins.split(",") if o.strip()],
    )

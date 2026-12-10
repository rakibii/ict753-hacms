"""Test setup.

Integration tests run against a real PostgreSQL database (TEST_DATABASE_URL, default
postgresql://hacms:hacms@localhost:5432/hacms_test). The schema is rebuilt from the migrations
once per run, and fresh synthetic data is loaded for each test module. The clock is pinned to
Tuesday 8 December 2026, 09:12 Sydney time, the day on the designs.

The rule tests (test_rules.py) need no database.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

os.environ.setdefault("API_SECRET_KEY", "test-only-secret-not-used-in-production-32b")
os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL", "postgresql://hacms:hacms@localhost:5432/hacms_test")
os.environ["HACMS_DEMO_NOW"] = "2026-12-08T09:12:00"
os.environ["HACMS_REMINDER_TICK_SECONDS"] = "0"
os.environ["HACMS_DEMO_TOOLS"] = "true"
for key in ("HACMS_SEED_ON_START", "HACMS_RESEED_IF_STALE", "HACMS_MIGRATE_ON_START"):
    os.environ.pop(key, None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest  # noqa: E402

DANA = "dana.whitfield@example.test"      # reception, Woy Woy (clinic 1)
MARCUS = "m.lenihan@example.test"         # clinic manager, Woy Woy
AYLIN = "a.serrano@example.test"          # provider 01, Woy Woy
TOMAS = "t.ferreira@example.test"         # reception, Gosford (clinic 2)
PRIYA = "p.nandakumar@example.test"       # administrator
PASSWORD = "hacms-demo"


def _database_available() -> bool:
    try:
        from sqlalchemy import create_engine, text

        from app.config import get_settings

        eng = create_engine(get_settings().database_url)
        with eng.connect() as conn:
            conn.execute(text("SELECT 1"))
        eng.dispose()
        return True
    except Exception:
        return False


@pytest.fixture(scope="session")
def database():
    """A migrated test database, or skip the integration tests when PostgreSQL is not running."""
    if not _database_available():
        pytest.skip("PostgreSQL is not available; set TEST_DATABASE_URL to run the integration tests")
    from sqlalchemy import text

    from app import clock
    from app.config import get_settings
    from app.db import engine
    from app.migrate import upgrade

    settings = get_settings()
    name = engine().url.database or ""
    if "test" not in name:
        pytest.exit(f"Refusing to rebuild '{name}': the test database's name must contain 'test'.", returncode=2)
    clock.configure(settings.demo_now, settings.timezone)
    with engine().begin() as conn:
        conn.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"))
    upgrade()
    return engine()


@pytest.fixture(scope="module")
def client(database):
    """An API client on freshly seeded data, with the clock back at 09:12."""
    from fastapi.testclient import TestClient

    from app import cache, clock
    from app.config import get_settings
    from app.main import app
    from app.seed.load import reseed

    settings = get_settings()
    clock.configure(settings.demo_now, settings.timezone)
    with database.begin() as conn:
        reseed(conn)
    cache.clear()
    with TestClient(app) as c:
        yield c


class Session:
    """A signed-in user, for calling the API as them."""

    def __init__(self, client, email: str) -> None:
        self.client = client
        res = client.post("/auth/login", json={"email": email, "password": PASSWORD})
        assert res.status_code == 200, res.text
        self.token = res.json()["token"]
        self.user = res.json()["user"]

    @property
    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token}"}

    def get(self, path: str, **kw):
        return self.client.get(path, headers=self.headers, **kw)

    def post(self, path: str, json=None, **kw):
        return self.client.post(path, json=json if json is not None else {}, headers=self.headers, **kw)

    def patch(self, path: str, json=None, **kw):
        return self.client.patch(path, json=json, headers=self.headers, **kw)

    def put(self, path: str, json=None, **kw):
        return self.client.put(path, json=json, headers=self.headers, **kw)


@pytest.fixture(scope="module")
def as_user(client):
    cache: dict[str, Session] = {}

    def make(email: str) -> Session:
        if email not in cache:
            cache[email] = Session(client, email)
        return cache[email]

    return make


def free_slot(session: Session, provider_ids: list[int], service_id: int, days: list[str]):
    """The first bookable slot for any of the providers on any of the days."""
    for day in days:
        for provider_id in provider_ids:
            res = session.get(f"/slots?service={service_id}&provider={provider_id}&date={day}")
            assert res.status_code == 200, res.text
            for slot in res.json()["slots"]:
                if slot["available"]:
                    return provider_id, slot
    raise AssertionError("no free slot found")

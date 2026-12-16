"""Who is asking, and the unit of work each request runs in.

Every request runs in one database transaction: it commits only when the handler finishes,
so a rejected request writes nothing. Audit entries for refused or rejected requests are
written again in a transaction of their own after the rollback, because the attempt itself
must be traceable (NFR-8, acceptance scenario 6).
"""
from __future__ import annotations

import json
import logging
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Iterator
from zoneinfo import ZoneInfo

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import Connection, text
from sqlalchemy.exc import DBAPIError

from . import cache, clock, policy
from .config import get_settings
from .db import engine, row
from .errors import SESSION_ENDED, ApiError, fail
from .rbac import may
from .reference import Ref, load_ref
from .security import token_digest

log = logging.getLogger("hacms")

_bearer = HTTPBearer(auto_error=False, description="The token returned by POST /auth/login.")


@dataclass(frozen=True)
class Actor:
    id: int
    name: str
    email: str
    role: str
    clinic_id: int | None
    provider_id: int | None
    session_id: int
    must_change_password: bool


def with_session(credentials: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> Actor:
    """Whoever holds the token. No token, an unknown token, a disabled account or an idle session is 401."""
    if credentials is None or not credentials.credentials:
        fail(401, SESSION_ENDED)
    digest = token_digest(credentials.credentials)
    moment = clock.now()
    ended = False
    with engine().begin() as conn:
        found = row(conn, """
            SELECT s.session_id, s.last_seen_at, u.user_id, u.full_name, u.email, u.role::text AS role,
                   u.clinic_id, u.provider_id, u.active, u.must_change_password
            FROM user_session s JOIN app_user u ON u.user_id = s.user_id
            WHERE s.token_hash = :digest AND s.ended_at IS NULL""", digest=digest)
        if found is None:
            fail(401, SESSION_ENDED)
        idle = timedelta(minutes=int(policy.load(conn)["idleSignOutMinutes"]))
        if not found["active"] or moment - found["last_seen_at"] > idle:
            conn.execute(text("UPDATE user_session SET ended_at = :now WHERE session_id = :id"),
                         {"now": moment, "id": found["session_id"]})
            ended = True
        elif moment - found["last_seen_at"] > timedelta(seconds=15):
            conn.execute(text("UPDATE user_session SET last_seen_at = :now WHERE session_id = :id"),
                         {"now": moment, "id": found["session_id"]})
    if ended:
        fail(401, SESSION_ENDED)
    return Actor(id=found["user_id"], name=found["full_name"], email=found["email"], role=found["role"],
                 clinic_id=found["clinic_id"], provider_id=found["provider_id"], session_id=found["session_id"],
                 must_change_password=found["must_change_password"])


def signed_in(user: Actor = Depends(with_session)) -> Actor:
    """The signed-in user. Someone on a one-time password can do nothing until they have chosen their own."""
    if user.must_change_password:
        fail(403, "Choose your own password before you continue.", passwordChange=True)
    return user


class Ctx:
    """One request's view of the world: the connection, the actor, the time and the policy."""

    def __init__(self, conn: Connection, user: Actor, now: datetime) -> None:
        self.conn = conn
        self.user = user
        self.now = now
        self.side: list[dict[str, Any]] = []
        self.writes = False
        self._policy: dict[str, Any] | None = None
        self._ref: Ref | None = None

    # ------------------------------------------------------------ lazily loaded facts

    @property
    def policy(self) -> dict[str, Any]:
        if self._policy is None:
            self._policy = policy.load(self.conn)
        return self._policy

    @property
    def ref(self) -> Ref:
        if self._ref is None:
            self._ref = load_ref(self.conn)
        return self._ref

    def refresh_ref(self) -> Ref:
        self._ref = None
        return self.ref

    @property
    def tz(self) -> ZoneInfo:
        """The user's clinic time zone, or the organisation's for an administrator."""
        if self.user.clinic_id is not None and self.user.clinic_id in self.ref.clinics:
            return self.ref.clinics[self.user.clinic_id].tz
        return clock.zone(get_settings().timezone)

    @property
    def today(self) -> str:
        return clock.day_key(self.now, self.tz)

    # ------------------------------------------------------------ audit and permissions

    def audit(self, action: str, entity: str, entity_id: str | int | None, outcome: str, clinic_id: int | None,
              detail: dict[str, Any] | None = None, persist: bool = False) -> dict[str, Any]:
        entry = {"user_id": self.user.id, "action": action, "entity": entity,
                 "entity_id": None if entity_id is None else str(entity_id), "outcome": outcome,
                 "occurred_at": self.now, "clinic_id": clinic_id, "detail": detail}
        write_audit(self.conn, entry)
        if persist:
            self.side.append(entry)
        return entry

    def deny(self, action: str, entity: str, entity_id: str | int | None, clinic_id: int | None):
        """Refuse with 403 and log it. The message names nothing about the record."""
        self.audit(action, entity, entity_id, "denied", clinic_id, {"reason": "role or clinic scope"}, persist=True)
        raise ApiError(403, "not permitted", audit={"action": action, "at": clock.iso(self.now)})

    def require(self, permission: str, clinic_id: int | None = None, provider_id: int | None = None,
                entity: str = "request", entity_id: str | int | None = None) -> None:
        if not may(self.user, permission, clinic_id, provider_id):
            self.deny(permission, entity, entity_id, clinic_id)

    def clinic_for(self, requested: str | int | None) -> int:
        """The clinic a request works on: the user's own, or any clinic for an administrator.
        A request for another clinic is passed through so that the permission check refuses it."""
        if self.user.role == "administrator":
            clinic_id = _int_or(requested, 1)
            if clinic_id not in self.ref.clinics:
                fail(404, "That clinic does not exist.")
            return clinic_id
        if requested not in (None, "") and _int_or(requested, -1) != self.user.clinic_id:
            return _int_or(requested, -1)
        return self.user.clinic_id  # type: ignore[return-value]


def _int_or(value: Any, default: int) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def write_audit(conn: Connection, entry: dict[str, Any]) -> None:
    conn.execute(text("""
        INSERT INTO audit_event (user_id, action, entity, entity_id, outcome, occurred_at, detail, clinic_id)
        VALUES (:user_id, :action, :entity, :entity_id, :outcome, :occurred_at, CAST(:detail AS jsonb), :clinic_id)"""),
        {**entry, "detail": None if entry.get("detail") is None else json.dumps(entry["detail"])})


def _is_exclusion_violation(exc: BaseException) -> bool:
    return isinstance(exc, DBAPIError) and getattr(getattr(exc, "orig", None), "sqlstate", None) == "23P01"


@contextmanager
def unit(user: Actor, writes: bool = False) -> Iterator[Ctx]:
    """Run a request in one transaction. On failure, roll back and keep the audit trail."""
    conn = engine().connect()
    trans = conn.begin()
    ctx = Ctx(conn, user, clock.now())
    ctx.writes = writes
    try:
        yield ctx
        trans.commit()
        if ctx.writes:
            cache.bump()
    except BaseException as exc:
        trans.rollback()
        if ctx.side:
            try:
                with engine().begin() as audit_conn:
                    for entry in ctx.side:
                        write_audit(audit_conn, entry)
            except Exception:  # pragma: no cover - the original error matters more
                log.exception("could not keep the audit entries of a failed request")
        if _is_exclusion_violation(exc):
            # Another transaction took the time first (acceptance scenario 1, NFR-3).
            raise ApiError(409, "Another booking took that time a moment ago. Nothing was saved.") from exc
        raise
    finally:
        conn.close()

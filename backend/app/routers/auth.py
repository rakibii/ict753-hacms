"""Sign-in and sessions (screen 01, and the 401 rule on screen 27).

Wrong email, wrong password and a disabled account all get the same message, so a sign-in
attempt cannot find out which accounts exist. After the policy's number of failed attempts
the account locks until an administrator resets it. Every attempt is audited.
"""
from __future__ import annotations

from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, Response
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import Connection, text

from .. import clock, policy
from ..config import get_settings
from ..context import Actor, _bearer, signed_in, write_audit
from ..db import engine, row
from ..errors import fail
from ..schemas import DemoAccounts, LoginIn, LoginResult, SessionUser
from ..security import burn_time, new_token, token_digest, verify_password

router = APIRouter(tags=["auth"])

GENERIC = "Email or password is not recognised."
LOCKED = "This account is locked after too many failed sign-ins. Ask your administrator to unlock it."


def session_user(conn: Connection, user_id: int) -> dict[str, Any]:
    u = row(conn, """
        SELECT u.user_id, u.full_name, u.email, u.role::text AS role, u.clinic_id, c.name AS clinic_name,
               c.short_name AS clinic_short, u.provider_id, p.full_name AS provider_code, u.must_change_password
        FROM app_user u
        LEFT JOIN clinic c ON c.clinic_id = u.clinic_id
        LEFT JOIN provider p ON p.provider_id = u.provider_id
        WHERE u.user_id = :id""", id=user_id)
    assert u is not None
    return {"id": u["user_id"], "name": u["full_name"], "email": u["email"], "role": u["role"],
            "clinicId": u["clinic_id"], "clinicName": u["clinic_name"], "clinicShort": u["clinic_short"],
            "providerId": u["provider_id"], "providerCode": u["provider_code"],
            "mustChangePassword": u["must_change_password"]}


@router.post("/auth/login", response_model=LoginResult, summary="Sign in with email and password")
def login(body: LoginIn) -> dict[str, Any]:
    email = (body.email or "").strip().lower()
    password = body.password or ""
    if not email or not password:
        fail(422, "Enter your work email and password.", field="email" if not email else "password")

    moment = clock.now()
    problem: str | None = None
    result: dict[str, Any] | None = None
    with engine().begin() as conn:
        user = row(conn, "SELECT user_id, clinic_id, password_hash, active, failed_sign_ins FROM app_user "
                         "WHERE email = :email FOR UPDATE", email=email)
        lock_after = int(policy.load(conn)["lockAfterFailedSignIns"])

        def record(outcome: str, reason: str | None = None) -> None:
            write_audit(conn, {"user_id": user["user_id"] if user else None, "action": "auth:sign_in",
                               "entity": "session", "entity_id": None, "outcome": outcome, "occurred_at": moment,
                               "clinic_id": user["clinic_id"] if user else None,
                               "detail": {"reason": reason} if reason else None})

        if user is None:
            burn_time()
            record("denied", "unknown email")
            problem = GENERIC
        elif user["failed_sign_ins"] >= lock_after:
            record("denied", "account locked")
            problem = LOCKED
        elif not verify_password(password, user["password_hash"]):
            failed = user["failed_sign_ins"] + 1
            conn.execute(text("UPDATE app_user SET failed_sign_ins = :failed, "
                              "locked_until = CASE WHEN :failed >= :limit THEN :now ELSE locked_until END "
                              "WHERE user_id = :id"),
                         {"failed": failed, "limit": lock_after, "now": moment, "id": user["user_id"]})
            record("denied", "wrong password")
            problem = GENERIC
        elif not user["active"]:
            record("denied", "account disabled")
            problem = GENERIC
        else:
            conn.execute(text("UPDATE app_user SET failed_sign_ins = 0, locked_until = NULL WHERE user_id = :id"),
                         {"id": user["user_id"]})
            record("allowed")
            # Tidy away sessions that ended or went idle more than a day ago.
            conn.execute(text("DELETE FROM user_session WHERE last_seen_at < :cutoff OR ended_at < :cutoff"),
                         {"cutoff": moment - timedelta(days=1)})
            token = new_token()
            conn.execute(text("INSERT INTO user_session (user_id, token_hash, created_at, last_seen_at) "
                              "VALUES (:user_id, :digest, :now, :now)"),
                         {"user_id": user["user_id"], "digest": token_digest(token), "now": moment})
            result = {"token": token, "user": session_user(conn, user["user_id"])}
    if problem:
        fail(401, problem)
    return result  # type: ignore[return-value]


@router.post("/auth/logout", status_code=204, summary="End this session")
def logout(credentials: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> Response:
    if credentials is not None and credentials.credentials:
        with engine().begin() as conn:
            conn.execute(text("UPDATE user_session SET ended_at = :now WHERE token_hash = :digest AND ended_at IS NULL"),
                         {"now": clock.now(), "digest": token_digest(credentials.credentials)})
    return Response(status_code=204)


@router.get("/me", response_model=SessionUser, summary="The signed-in user")
def me(user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with engine().connect() as conn:
        return session_user(conn, user.id)


@router.get("/auth/demo-accounts", response_model=DemoAccounts,
            summary="Demonstration accounts for the sign-in page (only while demo tools are on)")
def demo_accounts() -> dict[str, Any]:
    from ..seed.data import DEMO_ACCOUNT_IDS, DEMO_PASSWORD

    if not get_settings().demo_tools:
        fail(404, "not found")
    with engine().connect() as conn:
        found = conn.execute(text("""
            SELECT u.user_id, u.email, u.full_name, u.role::text AS role, COALESCE(c.short_name, 'All clinics') AS clinic
            FROM app_user u LEFT JOIN clinic c ON c.clinic_id = u.clinic_id
            WHERE u.user_id = ANY(:ids) AND u.active ORDER BY array_position(:ids, u.user_id)"""),
            {"ids": DEMO_ACCOUNT_IDS}).mappings().all()
    return {"password": DEMO_PASSWORD,
            "accounts": [{"email": r["email"], "name": r["full_name"], "role": r["role"], "clinic": r["clinic"]}
                         for r in found]}

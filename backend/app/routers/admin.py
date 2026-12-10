"""Administration: users and roles, clinics and providers, policy settings and the audit log
(screens 22 to 26; acceptance scenario 6 is read here, on the audit log).
"""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Body, Depends, Query
from fastapi.responses import PlainTextResponse
from sqlalchemy import text

from .. import clock, policy
from ..config import get_settings
from ..context import Actor, Ctx, signed_in, unit
from ..db import row, rows, scalar
from ..errors import fail
from ..rbac import MATRIX, ROLES
from ..schemas import (
    AuditView, Clinic, NewClinicIn, NewProviderIn, OneTimePassword, PermissionRow, Provider, SettingsChange,
    SettingsSaved, UserCreated, UserIn, UserView,
)
from ..security import hash_password, one_time_password
from .common import EMAIL, HM, csv_text, num, text_value

router = APIRouter(tags=["administration"])

USER_SQL = """
    SELECT u.user_id, u.full_name, u.email, u.role::text AS role, u.clinic_id, u.provider_id, u.active,
           u.must_change_password, u.failed_sign_ins, u.locked_until, u.created_at,
           c.name AS clinic_name, c.short_name AS clinic_short, p.full_name AS provider_code
    FROM app_user u
    LEFT JOIN clinic c ON c.clinic_id = u.clinic_id
    LEFT JOIN provider p ON p.provider_id = u.provider_id"""


def user_view(r: dict[str, Any]) -> dict[str, Any]:
    return {"id": r["user_id"], "name": r["full_name"], "email": r["email"], "role": r["role"],
            "clinicId": r["clinic_id"], "providerId": r["provider_id"], "active": r["active"],
            "mustChangePassword": r["must_change_password"], "failedSignIns": r["failed_sign_ins"],
            "lockedUntil": clock.iso(r["locked_until"]), "createdAt": clock.iso(r["created_at"]),
            "clinicName": r["clinic_name"], "clinicShort": r["clinic_short"], "providerCode": r["provider_code"]}


def _user_or_404(ctx: Ctx, user_id: int) -> dict[str, Any]:
    found = row(ctx.conn, f"{USER_SQL} WHERE u.user_id = :id", id=user_id)
    if found is None:
        fail(404, "That account does not exist.")
    return found


def _validate(ctx: Ctx, body: UserIn, existing: dict[str, Any] | None = None) -> dict[str, Any]:
    pick = lambda new, key: new if new not in (None, "") else (existing or {}).get(key)  # noqa: E731
    name = text_value(pick(body.name, "full_name"), "Full name", max_len=80, field="name")
    email = text_value(pick(body.email, "email"), "Work email", max_len=120, field="email").lower()
    if not EMAIL.match(email):
        fail(422, "Enter a work email such as name@example.test.", field="email")
    taken = scalar(ctx.conn, "SELECT 1 FROM app_user WHERE email = :e AND user_id <> :id",
                   e=email, id=existing["user_id"] if existing else 0)
    if taken:
        fail(422, "Another account already uses that email.", field="email")
    role = pick(body.role, "role")
    if role not in ROLES:
        fail(422, "Choose a role.", field="role")
    clinic_id = None
    if role != "administrator":
        clinic_id = num(pick(body.clinicId, "clinic_id"), "Clinic", field="clinicId")
        if clinic_id not in ctx.ref.clinics:
            fail(422, "Choose a clinic.", field="clinicId")
    provider_id = None
    if role == "provider":
        provider_id = num(pick(body.providerId, "provider_id"), "Linked provider record", field="providerId")
        provider = ctx.ref.providers.get(provider_id)
        if provider is None or provider.clinic_id != clinic_id:
            fail(422, "Link a provider record at the same clinic.", field="providerId")
        other = scalar(ctx.conn, "SELECT 1 FROM app_user WHERE provider_id = :p AND active AND user_id <> :id",
                       p=provider_id, id=existing["user_id"] if existing else 0)
        if other:
            fail(422, f"{provider.code} already has an account.", field="providerId")
    return {"name": name, "email": email, "role": role, "clinic_id": clinic_id, "provider_id": provider_id}


@router.get("/users", response_model=list[UserView], summary="All accounts, optionally filtered by name, email or clinic")
def list_users(q: str | None = None, user: Actor = Depends(signed_in)) -> list[dict[str, Any]]:
    with unit(user) as ctx:
        ctx.require("user:manage", entity="user")
        needle = (q or "").strip().lower()
        out = [user_view(r) for r in rows(ctx.conn, f"{USER_SQL} ORDER BY u.user_id")]
        if needle:
            out = [u for u in out if needle in u["name"].lower() or needle in u["email"]
                   or needle in (u["clinicName"] or "all clinics").lower()]
        return out


@router.get("/users/{user_id}", response_model=UserView, summary="One account")
def get_user(user_id: int, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        ctx.require("user:manage", entity="user", entity_id=user_id)
        return user_view(_user_or_404(ctx, user_id))


@router.post("/users", status_code=201, response_model=UserCreated,
             summary="Add an account; returns a one-time password, shown once")
def create_user(body: UserIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        ctx.require("user:manage", entity="user")
        v = _validate(ctx, body)
        password = one_time_password()
        new_id = scalar(ctx.conn, """
            INSERT INTO app_user (full_name, email, password_hash, role, clinic_id, provider_id, active,
                                  must_change_password, failed_sign_ins, created_at)
            VALUES (:name, :email, :hash, CAST(:role AS user_role), :clinic_id, :provider_id, TRUE, TRUE, 0, :now)
            RETURNING user_id""", **v, hash=hash_password(password), now=ctx.now)
        ctx.audit("user:manage", "user", new_id, "allowed", v["clinic_id"], {"change": "created", "role": v["role"]})
        return {"user": user_view(_user_or_404(ctx, new_id)), "oneTimePassword": password}


@router.patch("/users/{user_id}", response_model=UserView, summary="Change an account's name, email, role or clinic")
def update_user(user_id: int, body: UserIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        ctx.require("user:manage", entity="user", entity_id=user_id)
        existing = _user_or_404(ctx, user_id)
        v = _validate(ctx, body, existing)
        before = {"name": existing["full_name"], "email": existing["email"], "role": existing["role"],
                  "clinicId": existing["clinic_id"], "providerId": existing["provider_id"]}
        after = {"name": v["name"], "email": v["email"], "role": v["role"], "clinicId": v["clinic_id"],
                 "providerId": v["provider_id"]}
        detail = {k: f"{before[k] if before[k] is not None else 'none'} → {after[k] if after[k] is not None else 'none'}"
                  for k in before if str(before[k]) != str(after[k])}
        ctx.conn.execute(text("""UPDATE app_user SET full_name = :name, email = :email, role = CAST(:role AS user_role),
                                 clinic_id = :clinic_id, provider_id = :provider_id WHERE user_id = :id"""),
                         {**v, "id": user_id})
        ctx.audit("user:manage", "user", user_id, "allowed", v["clinic_id"], detail)
        return user_view(_user_or_404(ctx, user_id))


def _end_sessions(ctx: Ctx, user_id: int) -> None:
    ctx.conn.execute(text("UPDATE user_session SET ended_at = :now WHERE user_id = :id AND ended_at IS NULL"),
                     {"now": ctx.now, "id": user_id})


@router.post("/users/{user_id}/reset-password", response_model=OneTimePassword,
             summary="Issue a one-time password and unlock the account")
def reset_password(user_id: int, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        ctx.require("user:manage", entity="user", entity_id=user_id)
        existing = _user_or_404(ctx, user_id)
        password = one_time_password()
        ctx.conn.execute(text("""UPDATE app_user SET password_hash = :hash, must_change_password = TRUE,
                                 failed_sign_ins = 0, locked_until = NULL WHERE user_id = :id"""),
                         {"hash": hash_password(password), "id": user_id})
        if user_id != user.id:
            _end_sessions(ctx, user_id)
        ctx.audit("user:manage", "user", user_id, "allowed", existing["clinic_id"],
                  {"change": "password reset, account unlocked"})
        return {"oneTimePassword": password}


def _set_active(user_id: int, active: bool, user: Actor) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        ctx.require("user:manage", entity="user", entity_id=user_id)
        existing = _user_or_404(ctx, user_id)
        if user_id == user.id and not active:
            fail(422, "You cannot disable your own account.")
        if active and existing["provider_id"] is not None:
            other = scalar(ctx.conn, "SELECT 1 FROM app_user WHERE provider_id = :p AND active AND user_id <> :id",
                           p=existing["provider_id"], id=user_id)
            if other:
                fail(422, f"{existing['provider_code']} already has an active account.")
        ctx.conn.execute(text("UPDATE app_user SET active = :a WHERE user_id = :id"), {"a": active, "id": user_id})
        if not active:
            _end_sessions(ctx, user_id)
        ctx.audit("user:manage", "user", user_id, "allowed", existing["clinic_id"],
                  {"change": "enabled" if active else "disabled"})
        return user_view(_user_or_404(ctx, user_id))


@router.post("/users/{user_id}/disable", response_model=UserView, summary="Disable an account (its sessions end)")
def disable_user(user_id: int, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    return _set_active(user_id, False, user)


@router.post("/users/{user_id}/enable", response_model=UserView, summary="Enable an account")
def enable_user(user_id: int, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    return _set_active(user_id, True, user)


@router.get("/roles/permissions", response_model=list[PermissionRow], summary="The role and permission matrix")
def permissions(user: Actor = Depends(signed_in)) -> list[dict[str, Any]]:
    with unit(user) as ctx:
        ctx.require("user:manage", entity="roles")
        return [{"permission": m.permission, "label": m.label, "roles": list(m.roles)} for m in MATRIX]


# ---------------------------------------------------------------- master data (screen 24)

@router.post("/clinics", status_code=201, response_model=Clinic, summary="Add a clinic (configuration, not code: NFR-10)")
def create_clinic(body: NewClinicIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        ctx.require("masterdata:manage", entity="clinic")
        name = text_value(body.name, "Clinic name", max_len=80, field="name")
        if scalar(ctx.conn, "SELECT 1 FROM clinic WHERE lower(name) = lower(:n)", n=name):
            fail(422, "A clinic with that name already exists.", field="name")
        opens = text_value(body.opens, "Opens", field="opens")
        closes = text_value(body.closes, "Closes", field="closes")
        if not HM.match(opens) or not HM.match(closes) or closes <= opens:
            fail(422, "Closing time must be after opening time.", field="closes")
        days = []
        for d in body.openDays if body.openDays is not None else [1, 2, 3, 4, 5]:
            try:
                v = int(float(d))
            except (TypeError, ValueError):
                continue
            if 1 <= v <= 7 and v not in days:
                days.append(v)
        if not days:
            fail(422, "Choose at least one open day.", field="openDays")
        short = " ".join(name.split(" ")[:2])
        created = row(ctx.conn, """
            INSERT INTO clinic (name, short_name, timezone, opens_at, closes_at, open_days, walk_in_slots, walk_in_start,
                                walk_in_end)
            VALUES (:name, :short, :tz, :opens, :closes, CAST(:days AS smallint[]), 0, '12:00', '13:00')
            RETURNING clinic_id""", name=name, short=short, tz=get_settings().timezone, opens=opens, closes=closes,
            days=sorted(days))
        ctx.audit("masterdata:manage", "clinic", created["clinic_id"], "allowed", created["clinic_id"],
                  {"change": "created", "name": name})
        from .schedule import clinic_json

        return clinic_json(ctx.refresh_ref().clinics[created["clinic_id"]])


@router.post("/providers", status_code=201, response_model=Provider, summary="Add a provider record at a clinic")
def create_provider(body: NewProviderIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        ctx.require("masterdata:manage", entity="provider")
        clinic_id = num(body.clinicId, "Clinic", field="clinicId")
        if clinic_id not in ctx.ref.clinics:
            fail(422, "Choose a clinic.", field="clinicId")
        discipline = text_value(body.discipline, "Discipline", max_len=60, field="discipline")
        new_id = scalar(ctx.conn, "INSERT INTO provider (clinic_id, full_name, discipline, active) "
                                  "VALUES (:c, 'new', :d, TRUE) RETURNING provider_id", c=clinic_id, d=discipline)
        code = f"Provider {new_id:02d}"
        ctx.conn.execute(text("UPDATE provider SET full_name = :code WHERE provider_id = :id"), {"code": code, "id": new_id})
        ctx.audit("masterdata:manage", "provider", new_id, "allowed", clinic_id, {"change": "created", "discipline": discipline})
        return {"id": new_id, "clinicId": clinic_id, "code": code, "discipline": discipline, "active": True}


# ---------------------------------------------------------------- policy settings (screen 25)

@router.patch("/settings", response_model=SettingsSaved, summary="Change policy settings; each change is audited")
def update_settings(body: dict[str, Any] = Body(...), user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        ctx.require("settings:manage", entity="settings")
        current = ctx.policy
        changed: list[str] = []
        for key, allowed in policy.ALLOWED.items():
            if key not in body:
                continue
            value = policy.coerce(key, body[key])
            if value not in allowed:
                fail(422, f"{policy.LABELS[key]} has a value that is not allowed.", field=key)
            if current[key] != value:
                ctx.audit("settings:update", "settings", key, "allowed", None,
                          {"key": key, "from": str(current[key]), "to": str(value)})
                ctx.conn.execute(text("""
                    INSERT INTO policy_setting (key, value, changed_by, changed_at)
                    VALUES (:key, CAST(:value AS jsonb), :by, :now)
                    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, changed_by = EXCLUDED.changed_by,
                                                   changed_at = EXCLUDED.changed_at"""),
                    {"key": key, "value": json.dumps(value), "by": user.id, "now": ctx.now})
                current[key] = value
                changed.append(key)
        return {"settings": current, "changed": changed}


@router.get("/settings/changes", response_model=list[SettingsChange], summary="The latest policy changes")
def settings_changes(user: Actor = Depends(signed_in)) -> list[dict[str, Any]]:
    with unit(user) as ctx:
        ctx.require("settings:manage", entity="settings")
        found = rows(ctx.conn, """
            SELECT e.occurred_at, e.detail, CASE WHEN e.user_id IS NULL THEN 'System'
                                                 ELSE COALESCE(u.full_name, 'Unknown user') END AS by
            FROM audit_event e LEFT JOIN app_user u ON u.user_id = e.user_id
            WHERE e.action = 'settings:update' AND e.detail ? 'key'
            ORDER BY e.occurred_at DESC, e.audit_id DESC LIMIT 6""")
        out = []
        for r in found:
            key = r["detail"]["key"]
            if key not in policy.ALLOWED:
                continue
            out.append({"at": clock.iso(r["occurred_at"]), "by": r["by"], "label": policy.LABELS[key],
                        "from": policy.setting_text(key, policy.coerce(key, r["detail"].get("from"))),
                        "to": policy.setting_text(key, policy.coerce(key, r["detail"].get("to")))})
        return out


# ---------------------------------------------------------------- audit log (screen 26)

def _audit_rows(ctx: Ctx, outcome: str | None, who: str | None, days: str | None) -> list[dict[str, Any]]:
    try:
        n = int(days or 14)
    except ValueError:
        n = 14
    since = clock.local_midnight(clock.add_days(clock.day_key(ctx.now, ctx.tz), -n), ctx.tz)
    where = ["e.occurred_at >= :since"]
    params: dict[str, Any] = {"since": since}
    if outcome in ("allowed", "denied"):
        where.append("e.outcome = :outcome")
        params["outcome"] = outcome
    if who and who != "all":
        try:
            params["who"] = int(who)
        except ValueError:
            params["who"] = -1
        where.append("e.user_id = :who")
    found = rows(ctx.conn, f"""
        SELECT e.audit_id, e.occurred_at, e.user_id, e.action, e.entity, e.entity_id, e.outcome, e.clinic_id, e.detail,
               CASE WHEN e.user_id IS NULL THEN 'System' ELSE COALESCE(u.full_name, 'Unknown user') END AS user_name
        FROM audit_event e LEFT JOIN app_user u ON u.user_id = e.user_id
        WHERE {' AND '.join(where)}
        ORDER BY e.occurred_at DESC, e.audit_id DESC LIMIT 300""", **params)
    return [{"id": r["audit_id"], "at": clock.iso(r["occurred_at"]), "userId": r["user_id"], "action": r["action"],
             "entity": r["entity"], "entityId": r["entity_id"], "outcome": r["outcome"], "clinicId": r["clinic_id"],
             "detail": r["detail"], "userName": r["user_name"]} for r in found]


@router.get("/audit", response_model=list[AuditView], summary="The audit log: who did what, and whether it was allowed")
def list_audit(outcome: str | None = None, who: str | None = Query(None, alias="user"), days: str | None = None,
               user: Actor = Depends(signed_in)) -> list[dict[str, Any]]:
    with unit(user) as ctx:
        ctx.require("audit:read", entity="audit")
        return _audit_rows(ctx, outcome, who, days)


@router.get("/audit/export.csv", response_class=PlainTextResponse, summary="The audit log as CSV")
def export_audit(outcome: str | None = None, who: str | None = Query(None, alias="user"), days: str | None = None,
                 user: Actor = Depends(signed_in)) -> PlainTextResponse:
    import json

    with unit(user) as ctx:
        ctx.require("audit:read", entity="audit", entity_id="export")
        found = _audit_rows(ctx, outcome, who, days)
        table = [["occurred_at", "user", "action", "entity", "entity_id", "outcome", "clinic_id", "detail"],
                 *[[e["at"], e["userName"], e["action"], e["entity"], e["entityId"] or "", e["outcome"],
                    "" if e["clinicId"] is None else e["clinicId"],
                    json.dumps(e["detail"], separators=(",", ":"), ensure_ascii=False) if e["detail"] else ""]
                   for e in found]]
        return PlainTextResponse(csv_text(table), media_type="text/csv; charset=utf-8")

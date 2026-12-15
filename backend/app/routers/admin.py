"""Administration: accounts, the permission matrix and the audit log (screens 22 and 26;
acceptance scenario 6 is read here, on the audit log).

Not in the 70% milestone build: adding and editing accounts, clinics and providers, and
policy settings (screens 23 to 25).
"""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import PlainTextResponse

from .. import clock
from ..context import Actor, Ctx, signed_in, unit
from ..db import rows
from ..rbac import MATRIX
from ..schemas import AuditView, PermissionRow, UserView
from .common import csv_text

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


@router.get("/roles/permissions", response_model=list[PermissionRow], summary="The role and permission matrix")
def permissions(user: Actor = Depends(signed_in)) -> list[dict[str, Any]]:
    with unit(user) as ctx:
        ctx.require("user:manage", entity="roles")
        return [{"permission": m.permission, "label": m.label, "roles": list(m.roles)} for m in MATRIX]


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
    with unit(user) as ctx:
        ctx.require("audit:read", entity="audit", entity_id="export")
        found = _audit_rows(ctx, outcome, who, days)
        table = [["occurred_at", "user", "action", "entity", "entity_id", "outcome", "clinic_id", "detail"],
                 *[[e["at"], e["userName"], e["action"], e["entity"], e["entityId"] or "", e["outcome"],
                    "" if e["clinicId"] is None else e["clinicId"],
                    json.dumps(e["detail"], separators=(",", ":"), ensure_ascii=False) if e["detail"] else ""]
                   for e in found]]
        return PlainTextResponse(csv_text(table), media_type="text/csv; charset=utf-8")

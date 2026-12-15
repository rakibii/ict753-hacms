/**
 * Mock API: administration — the accounts list, the permission matrix and the
 * audit log (acceptance scenario 6).
 */
import type { AuditView, PermissionRow, UserView } from "../types";
import { addDaysKey, dayKey } from "../time";
import { requirePerm, type Ctx, type Handler } from "./core";
import { MATRIX } from "./rbac";
import type { StoredUser } from "./state";

function userView(ctx: Ctx, u: StoredUser): UserView {
  const { password: _password, ...rest } = u;
  void _password;
  const clinic = u.clinicId ? ctx.db.clinics.find((c) => c.id === u.clinicId) : null;
  return {
    ...rest,
    clinicName: clinic?.name ?? null,
    clinicShort: clinic?.shortName ?? null,
    providerCode: u.providerId ? (ctx.db.providers.find((p) => p.id === u.providerId)?.code ?? null) : null,
  };
}

const listUsers: Handler = (ctx, _p, req) => {
  requirePerm(ctx, "user:manage", {}, "user", null);
  const q = (req.query.get("q") ?? "").trim().toLowerCase();
  return ctx.db.users
    .map((u) => userView(ctx, u))
    .filter((u) => !q || u.name.toLowerCase().includes(q) || u.email.includes(q) || (u.clinicName ?? "all clinics").toLowerCase().includes(q))
    .sort((a, b) => a.id - b.id);
};

const permissions: Handler = (ctx) => {
  requirePerm(ctx, "user:manage", {}, "roles", null);
  const rows: PermissionRow[] = MATRIX.map((m) => ({ permission: m.permission, label: m.label, roles: m.roles }));
  return rows;
};

/* ------------------------------------------------------------------ audit */

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows: (string | number)[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}

function auditRows(ctx: Ctx, query: URLSearchParams): AuditView[] {
  const outcome = query.get("outcome") ?? "all";
  const userId = query.get("user");
  const days = Number(query.get("days") ?? 14);
  const since = addDaysKey(dayKey(new Date(ctx.nowMs)), -days);
  const names = new Map(ctx.db.users.map((u) => [u.id, u.name]));
  return ctx.db.audit
    .filter((e) => (outcome === "all" || e.outcome === outcome) && (!userId || userId === "all" || e.userId === Number(userId)) && dayKey(new Date(e.at)) >= since)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.id - a.id))
    .slice(0, 300)
    .map((e) => ({ ...e, userName: e.userId == null ? "System" : (names.get(e.userId) ?? "Unknown user") }));
}

const listAudit: Handler = (ctx, _p, req) => {
  requirePerm(ctx, "audit:read", {}, "audit", null);
  return auditRows(ctx, req.query);
};

const exportAudit: Handler = (ctx, _p, req) => {
  requirePerm(ctx, "audit:read", {}, "audit", "export");
  const rows = auditRows(ctx, req.query);
  return {
    __text: toCsv([
      ["occurred_at", "user", "action", "entity", "entity_id", "outcome", "clinic_id", "detail"],
      ...rows.map((e) => [e.at, e.userName, e.action, e.entity, e.entityId ?? "", e.outcome, e.clinicId ?? "", e.detail ? JSON.stringify(e.detail) : ""]),
    ]),
  };
};

export const ADMIN_ROUTES: [string, string, Handler][] = [
  ["GET", "/users", listUsers],
  ["GET", "/roles/permissions", permissions],
  ["GET", "/audit", listAudit],
  ["GET", "/audit/export.csv", exportAudit],
];

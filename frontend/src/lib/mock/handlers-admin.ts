/**
 * Mock API: administration — users and roles, clinics and providers, policy
 * settings and the audit log (acceptance scenario 6).
 */
import type { AuditView, PermissionRow, PolicySettings, Role, SettingsChange, UserView } from "../types";
import { addDaysKey, dayKey } from "../time";
import { audit, fail, num, requirePerm, str, type Ctx, type Handler } from "./core";
import { toCsv } from "./handlers-manage";
import { MATRIX } from "./rbac";
import type { StoredUser } from "./state";

const ROLES: Role[] = ["reception", "clinic_manager", "provider", "administrator"];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

/** A readable one-time password. Shown once; the user must change it at first sign-in. */
function oneTimePassword(): string {
  const words = ["harbour", "wattle", "ember", "lagoon", "granite", "saltbush", "kestrel", "banksia", "coral", "ridge"];
  const n = Math.floor(Math.random() * 9000) + 1000;
  return `${words[Math.floor(Math.random() * words.length)]}-${words[Math.floor(Math.random() * words.length)]}-${n}`;
}

function validateUser(ctx: Ctx, b: Record<string, unknown>, existing?: StoredUser) {
  const name = str(b.name ?? existing?.name, "Full name", { max: 80 });
  const email = str(b.email ?? existing?.email, "Work email", { max: 120 }).toLowerCase();
  if (!EMAIL.test(email)) fail(422, "Enter a work email such as name@example.test.", { field: "email" });
  if (ctx.db.users.some((u) => u.email === email && u.id !== existing?.id)) fail(422, "Another account already uses that email.", { field: "email" });
  const role = (b.role ?? existing?.role) as Role;
  if (!ROLES.includes(role)) fail(422, "Choose a role.", { field: "role" });
  let clinicId: number | null = role === "administrator" ? null : num(b.clinicId ?? existing?.clinicId, "Clinic");
  if (clinicId != null && !ctx.db.clinics.some((c) => c.id === clinicId)) fail(422, "Choose a clinic.", { field: "clinicId" });
  let providerId: number | null = null;
  if (role === "provider") {
    providerId = num(b.providerId ?? existing?.providerId, "Linked provider record");
    const provider = ctx.db.providers.find((p) => p.id === providerId);
    if (!provider || provider.clinicId !== clinicId) fail(422, "Link a provider record at the same clinic.", { field: "providerId" });
    if (ctx.db.users.some((u) => u.providerId === providerId && u.active && u.id !== existing?.id)) fail(422, `${provider.code} already has an account.`, { field: "providerId" });
  }
  if (role === "administrator") clinicId = null;
  return { name, email, role, clinicId, providerId };
}

const listUsers: Handler = (ctx, _p, req) => {
  requirePerm(ctx, "user:manage", {}, "user", null);
  const q = (req.query.get("q") ?? "").trim().toLowerCase();
  return ctx.db.users
    .map((u) => userView(ctx, u))
    .filter((u) => !q || u.name.toLowerCase().includes(q) || u.email.includes(q) || (u.clinicName ?? "all clinics").toLowerCase().includes(q))
    .sort((a, b) => a.id - b.id);
};

const getUser: Handler = (ctx, p) => {
  requirePerm(ctx, "user:manage", {}, "user", p.id);
  const u = ctx.db.users.find((x) => x.id === Number(p.id));
  if (!u) fail(404, "That account does not exist.");
  return userView(ctx, u);
};

const createUser: Handler = (ctx, _p, req) => {
  requirePerm(ctx, "user:manage", {}, "user", null);
  const v = validateUser(ctx, req.body);
  const password = oneTimePassword();
  const user: StoredUser = { id: ++ctx.db.seq.user, ...v, active: true, mustChangePassword: true, failedSignIns: 0, lockedUntil: null, createdAt: ctx.nowIso, password };
  ctx.db.users.push(user);
  audit(ctx, { action: "user:manage", entity: "user", entityId: String(user.id), outcome: "allowed", clinicId: user.clinicId, detail: { change: "created", role: user.role } });
  return { __status: 201, body: { user: userView(ctx, user), oneTimePassword: password } };
};

const updateUser: Handler = (ctx, p, req) => {
  requirePerm(ctx, "user:manage", {}, "user", p.id);
  const u = ctx.db.users.find((x) => x.id === Number(p.id));
  if (!u) fail(404, "That account does not exist.");
  const v = validateUser(ctx, req.body, u);
  const detail: Record<string, string> = {};
  for (const k of ["name", "email", "role", "clinicId", "providerId"] as const) if (String(u[k]) !== String(v[k])) detail[k] = `${u[k] ?? "none"} → ${v[k] ?? "none"}`;
  Object.assign(u, v);
  audit(ctx, { action: "user:manage", entity: "user", entityId: String(u.id), outcome: "allowed", clinicId: u.clinicId, detail });
  return userView(ctx, u);
};

const resetPassword: Handler = (ctx, p) => {
  requirePerm(ctx, "user:manage", {}, "user", p.id);
  const u = ctx.db.users.find((x) => x.id === Number(p.id));
  if (!u) fail(404, "That account does not exist.");
  const password = oneTimePassword();
  u.password = password;
  u.mustChangePassword = true;
  u.failedSignIns = 0;
  u.lockedUntil = null;
  audit(ctx, { action: "user:manage", entity: "user", entityId: String(u.id), outcome: "allowed", clinicId: u.clinicId, detail: { change: "password reset, account unlocked" } });
  return { oneTimePassword: password };
};

const setActive =
  (active: boolean): Handler =>
  (ctx, p) => {
    requirePerm(ctx, "user:manage", {}, "user", p.id);
    const u = ctx.db.users.find((x) => x.id === Number(p.id));
    if (!u) fail(404, "That account does not exist.");
    if (u.id === ctx.user.id && !active) fail(422, "You cannot disable your own account.");
    u.active = active;
    audit(ctx, { action: "user:manage", entity: "user", entityId: String(u.id), outcome: "allowed", clinicId: u.clinicId, detail: { change: active ? "enabled" : "disabled" } });
    return userView(ctx, u);
  };

const permissions: Handler = (ctx) => {
  requirePerm(ctx, "user:manage", {}, "roles", null);
  const rows: PermissionRow[] = MATRIX.map((m) => ({ permission: m.permission, label: m.label, roles: m.roles }));
  return rows;
};

/* ------------------------------------------------------------------ master data */

const createClinic: Handler = (ctx, _p, req) => {
  requirePerm(ctx, "masterdata:manage", {}, "clinic", null);
  const name = str(req.body.name, "Clinic name", { max: 80 });
  if (ctx.db.clinics.some((c) => c.name.toLowerCase() === name.toLowerCase())) fail(422, "A clinic with that name already exists.", { field: "name" });
  const opens = str(req.body.opens, "Opens");
  const closes = str(req.body.closes, "Closes");
  if (!/^\d{2}:\d{2}$/.test(opens) || !/^\d{2}:\d{2}$/.test(closes) || closes <= opens) fail(422, "Closing time must be after opening time.", { field: "closes" });
  const openDays = Array.isArray(req.body.openDays) ? (req.body.openDays as unknown[]).map(Number) : [1, 2, 3, 4, 5];
  const clinic = {
    id: ++ctx.db.seq.clinic,
    name,
    shortName: name.split(" ").slice(0, 2).join(" "),
    timezone: "Australia/Sydney",
    openDays,
    opens,
    closes,
    walkInSlots: 0,
    walkInStart: "12:00",
    walkInEnd: "13:00",
  };
  ctx.db.clinics.push(clinic);
  audit(ctx, { action: "masterdata:manage", entity: "clinic", entityId: String(clinic.id), outcome: "allowed", clinicId: clinic.id, detail: { change: "created", name } });
  return { __status: 201, body: clinic };
};

const createProvider: Handler = (ctx, _p, req) => {
  requirePerm(ctx, "masterdata:manage", {}, "provider", null);
  const clinicId = num(req.body.clinicId, "Clinic");
  if (!ctx.db.clinics.some((c) => c.id === clinicId)) fail(422, "Choose a clinic.", { field: "clinicId" });
  const discipline = str(req.body.discipline, "Discipline", { max: 60 });
  const id = ++ctx.db.seq.provider;
  const provider = { id, clinicId, code: `Provider ${String(id).padStart(2, "0")}`, discipline, active: true };
  ctx.db.providers.push(provider);
  ctx.db.rosters.push({ providerId: id, days: [] });
  audit(ctx, { action: "masterdata:manage", entity: "provider", entityId: String(id), outcome: "allowed", clinicId, detail: { change: "created", discipline } });
  return { __status: 201, body: provider };
};

/* ------------------------------------------------------------------ settings */

export const SETTING_LABELS: Record<keyof PolicySettings, string> = {
  lateCancelHours: "Late-cancellation notice",
  bookingWindowWeeks: "Booking window",
  noShowPromptMinutes: "No-show prompt",
  reminderChannel: "Default channel",
  reminderHours: "Send before appointment",
  reminderRetry: "Retry failed reminders",
  idleSignOutMinutes: "Sign out after inactivity",
  lockAfterFailedSignIns: "Lock after failed sign-ins",
};

const ALLOWED: { [K in keyof PolicySettings]: PolicySettings[K][] } = {
  lateCancelHours: [12, 24, 48],
  bookingWindowWeeks: [4, 8, 12, 16, 26],
  noShowPromptMinutes: [10, 15, 20, 30],
  reminderChannel: ["sms", "email"],
  reminderHours: [24, 48, 72],
  reminderRetry: ["none", "once_1h", "twice_1h"],
  idleSignOutMinutes: [15, 30, 60],
  lockAfterFailedSignIns: [3, 5, 10],
};

export function settingText(key: keyof PolicySettings, value: unknown): string {
  switch (key) {
    case "lateCancelHours":
    case "reminderHours":
      return `${value} hours`;
    case "bookingWindowWeeks":
      return `${value} weeks`;
    case "noShowPromptMinutes":
      return `${value} min after start`;
    case "idleSignOutMinutes":
      return `${value} minutes`;
    case "lockAfterFailedSignIns":
      return `${value} attempts`;
    case "reminderChannel":
      return value === "sms" ? "SMS" : "Email";
    case "reminderRetry":
      return value === "none" ? "Never" : value === "once_1h" ? "Once, after 1 hour" : "Twice, an hour apart";
    default:
      return String(value);
  }
}

const updateSettings: Handler = (ctx, _p, req) => {
  requirePerm(ctx, "settings:manage", {}, "settings", null);
  const s = ctx.db.settings as unknown as Record<string, unknown>;
  const changed: string[] = [];
  for (const key of Object.keys(ALLOWED) as (keyof PolicySettings)[]) {
    if (!(key in req.body)) continue;
    const raw = req.body[key];
    const value = typeof ALLOWED[key][0] === "number" ? Number(raw) : raw;
    if (!(ALLOWED[key] as unknown[]).includes(value)) fail(422, `${SETTING_LABELS[key]} has a value that is not allowed.`, { field: key });
    if (s[key] !== value) {
      audit(ctx, { action: "settings:update", entity: "settings", entityId: key, outcome: "allowed", clinicId: null, detail: { key, from: String(s[key]), to: String(value) } });
      s[key] = value;
      changed.push(key);
    }
  }
  return { settings: ctx.db.settings, changed };
};

const settingsChanges: Handler = (ctx) => {
  requirePerm(ctx, "settings:manage", {}, "settings", null);
  const list: SettingsChange[] = ctx.db.audit
    .filter((e) => e.action === "settings:update" && e.detail?.key)
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, 6)
    .map((e) => {
      const key = e.detail!.key as keyof PolicySettings;
      const asValue = (v: unknown) => (typeof ALLOWED[key]?.[0] === "number" ? Number(v) : v);
      return {
        at: e.at,
        by: ctx.db.users.find((u) => u.id === e.userId)?.name ?? "System",
        label: SETTING_LABELS[key] ?? key,
        from: settingText(key, asValue(e.detail!.from)),
        to: settingText(key, asValue(e.detail!.to)),
      };
    });
  return list;
};

/* ------------------------------------------------------------------ audit */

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
  ["GET", "/users/:id", getUser],
  ["POST", "/users", createUser],
  ["PATCH", "/users/:id", updateUser],
  ["POST", "/users/:id/reset-password", resetPassword],
  ["POST", "/users/:id/disable", setActive(false)],
  ["POST", "/users/:id/enable", setActive(true)],
  ["GET", "/roles/permissions", permissions],
  ["POST", "/clinics", createClinic],
  ["POST", "/providers", createProvider],
  ["PATCH", "/settings", updateSettings],
  ["GET", "/settings/changes", settingsChanges],
  ["GET", "/audit", listAudit],
  ["GET", "/audit/export.csv", exportAudit],
];

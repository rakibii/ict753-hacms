/**
 * The mock API: a small in-browser server that answers the same routes the
 * FastAPI service will offer, with the same status codes (201, 401, 403, 404,
 * 409, 422). Swap to the real API with NEXT_PUBLIC_API_MODE=live.
 */
import type { LoginResult, SessionUser } from "../types";
import { MINUTE, now } from "../time";
import { HttpError, fail, type Ctx, type Handler, type MockRequest } from "./core";
import { ADMIN_ROUTES } from "./handlers-admin";
import { DESK_ROUTES } from "./handlers-desk";
import { MANAGE_ROUTES } from "./handlers-manage";
import "./seed";
import { cloneDb, commitDb, loadDb, loadSessions, resetDb, saveSessions, type MockDB, type MockSession, type StoredUser } from "./state";

export interface MockResponse {
  status: number;
  body: unknown;
  text?: string;
}

type Route = { method: string; pattern: RegExp; keys: string[]; handler: Handler; open?: boolean };

function compile(method: string, path: string, handler: Handler, open = false): Route {
  const keys: string[] = [];
  const pattern = new RegExp(
    "^" +
      path.replace(/[.]/g, "\\.").replace(/:(\w+)/g, (_m, k: string) => {
        keys.push(k);
        return "([^/]+)";
      }) +
      "$",
  );
  return { method, pattern, keys, handler, open };
}

/* ------------------------------------------------------------------ auth */

export function sessionUser(db: MockDB, u: StoredUser): SessionUser {
  const clinic = u.clinicId ? db.clinics.find((c) => c.id === u.clinicId) : null;
  const provider = u.providerId ? db.providers.find((p) => p.id === u.providerId) : null;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    clinicId: u.clinicId,
    clinicName: clinic?.name ?? null,
    clinicShort: clinic?.shortName ?? null,
    providerId: u.providerId,
    providerCode: provider?.code ?? null,
    mustChangePassword: u.mustChangePassword,
  };
}

function newToken(): string {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  return `mock.${c?.randomUUID ? c.randomUUID() : Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

const GENERIC_LOGIN_ERROR = "Email or password is not recognised.";

function login(req: MockRequest): MockResponse {
  const db = cloneDb(loadDb());
  const nowIso = now().toISOString();
  const email = String(req.body.email ?? "")
    .trim()
    .toLowerCase();
  const password = String(req.body.password ?? "");
  const user = db.users.find((u) => u.email === email);
  const record = (outcome: "allowed" | "denied", reason?: string) => {
    db.audit.push({
      id: ++db.seq.audit,
      at: nowIso,
      userId: user?.id ?? null,
      action: "auth:sign_in",
      entity: "session",
      entityId: null,
      outcome,
      clinicId: user?.clinicId ?? null,
      ...(reason ? { detail: { reason } } : {}),
    });
  };
  if (!email || !password) return { status: 422, body: { detail: "Enter your work email and password.", field: !email ? "email" : "password" } };

  if (!user) {
    record("denied", "unknown email");
    commitDb(db);
    return { status: 401, body: { detail: GENERIC_LOGIN_ERROR } };
  }
  if (user.failedSignIns >= db.settings.lockAfterFailedSignIns) {
    record("denied", "account locked");
    commitDb(db);
    return { status: 401, body: { detail: "This account is locked after too many failed sign-ins. Ask your administrator to unlock it." } };
  }
  if (user.password !== password) {
    user.failedSignIns += 1;
    record("denied", "wrong password");
    commitDb(db);
    return { status: 401, body: { detail: GENERIC_LOGIN_ERROR } };
  }
  if (!user.active) {
    record("denied", "account disabled");
    commitDb(db);
    return { status: 401, body: { detail: GENERIC_LOGIN_ERROR } };
  }
  user.failedSignIns = 0;
  record("allowed");
  commitDb(db);

  const session: MockSession = { token: newToken(), userId: user.id, createdAt: nowIso, lastSeenAt: nowIso };
  saveSessions([...loadSessions().filter((s) => new Date(s.lastSeenAt).getTime() > now().getTime() - 24 * 60 * MINUTE), session]);
  const result: LoginResult = { token: session.token, user: sessionUser(db, user) };
  return { status: 200, body: result };
}

/** Change your own password. As in the API, a wrong current password counts as a failed sign-in. */
function changePassword(req: MockRequest): MockResponse {
  const db = cloneDb(loadDb());
  const user = authenticate(db, req.token).user;
  const current = String(req.body.currentPassword ?? "");
  const next = String(req.body.newPassword ?? "");
  if (!current) fail(422, "Enter your current password.", { field: "currentPassword" });
  if (next.length < 10) fail(422, "Use at least 10 characters.", { field: "newPassword" });
  if (new TextEncoder().encode(next).length > 72) fail(422, "Use 72 characters or fewer.", { field: "newPassword" });
  if (next === current) fail(422, "Choose a password that is different from the current one.", { field: "newPassword" });

  const right = user.password === current;
  user.failedSignIns = right ? 0 : user.failedSignIns + 1;
  const locked = user.failedSignIns >= db.settings.lockAfterFailedSignIns;
  if (right) {
    user.password = next;
    user.mustChangePassword = false;
    user.lockedUntil = null;
  }
  // After a change only this session goes on; a locked account has none.
  if (right || locked) saveSessions(loadSessions().filter((s) => s.userId !== user.id || (right && s.token === req.token)));
  db.audit.push({
    id: ++db.seq.audit,
    at: now().toISOString(),
    userId: user.id,
    action: "auth:change_password",
    entity: "user",
    entityId: String(user.id),
    outcome: right ? "allowed" : "denied",
    clinicId: user.clinicId,
    ...(right ? {} : { detail: { reason: locked ? "wrong password, account locked" : "wrong password" } }),
  });
  commitDb(db);
  if (right) return { status: 200, body: sessionUser(db, user) };
  if (locked) fail(401, "Your session ended. Sign in again to continue.");
  fail(422, "That is not your current password.", { field: "currentPassword" });
}

/** Find the session for a token, enforcing the idle sign-out and disabled accounts. */
function authenticate(db: MockDB, token: string | null): { user: StoredUser; session: MockSession } {
  const sessions = loadSessions();
  const session = sessions.find((s) => s.token === token);
  if (!token || !session) fail(401, "Your session ended. Sign in again to continue.");
  const user = db.users.find((u) => u.id === session.userId);
  const idleMs = db.settings.idleSignOutMinutes * MINUTE;
  if (!user || !user.active || now().getTime() - new Date(session.lastSeenAt).getTime() > idleMs) {
    saveSessions(sessions.filter((s) => s.token !== token));
    fail(401, "Your session ended. Sign in again to continue.");
  }
  session.lastSeenAt = now().toISOString();
  saveSessions(sessions);
  return { user, session };
}

/* ------------------------------------------------------------------ demo helpers (mock only) */

const demoRoutes: [string, string, Handler][] = [
  [
    "POST",
    "/demo/race",
    (ctx, _p, req) => {
      ctx.db.demo.raceNextBooking = req.body.on !== false;
      return { raceNextBooking: ctx.db.demo.raceNextBooking };
    },
  ],
  ["GET", "/demo/state", (ctx) => ctx.db.demo],
  [
    "GET",
    "/demo/other-clinic-appointment",
    (ctx) => {
      const other = ctx.db.appointments.find((a) => a.clinicId !== ctx.user.clinicId && a.status === "booked" && new Date(a.startAt).getTime() > ctx.nowMs);
      if (!other) fail(404, "No appointment at another clinic was found.");
      return { id: other.id };
    },
  ],
];

const ROUTES: Route[] = [...DESK_ROUTES, ...MANAGE_ROUTES, ...ADMIN_ROUTES, ...demoRoutes].map(([m, p, h]) => compile(m, p, h));

/* ------------------------------------------------------------------ dispatch */

export function handle(input: { method: string; path: string; body?: unknown; token: string | null }): MockResponse {
  const url = new URL(input.path, "http://mock.local");
  const req: MockRequest = {
    method: input.method.toUpperCase(),
    path: url.pathname,
    query: url.searchParams,
    body: (input.body && typeof input.body === "object" ? input.body : {}) as Record<string, unknown>,
    token: input.token,
  };

  try {
    if (req.method === "POST" && req.path === "/auth/login") return login(req);
    if (req.method === "POST" && req.path === "/auth/password") return changePassword(req);
    if (req.method === "POST" && req.path === "/demo/reset") {
      resetDb();
      return { status: 200, body: { ok: true } };
    }

    const base = loadDb();
    if (req.method === "POST" && req.path === "/auth/logout") {
      saveSessions(loadSessions().filter((s) => s.token !== req.token));
      return { status: 204, body: null };
    }

    let route: Route | undefined;
    let params: Record<string, string> = {};
    const allowed: string[] = [];
    for (const r of ROUTES) {
      const m = r.pattern.exec(req.path);
      if (!m) continue;
      allowed.push(r.method);
      if (r.method !== req.method) continue;
      route = r;
      params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      break;
    }

    const { user, session } = authenticate(base, req.token);
    if (req.method === "GET" && req.path === "/me") return { status: 200, body: sessionUser(base, user) };
    if (user.mustChangePassword) fail(403, "Choose your own password before you continue.", { passwordChange: true });
    if (!route) return allowed.length ? { status: 405, body: { detail: "method not allowed" } } : { status: 404, body: { detail: "not found" } };

    const writes = req.method !== "GET";
    const db = writes ? cloneDb(base) : base;
    const nowDate = now();
    const ctx: Ctx = { db, user: db.users.find((u) => u.id === user.id)!, session, nowMs: nowDate.getTime(), nowIso: nowDate.toISOString(), side: [], dirty: false };

    try {
      const out = route.handler(ctx, params, req) as { __status?: number; body?: unknown; __text?: string } | unknown;
      if (writes) commitDb(db);
      else if (ctx.dirty) commitDb(db);
      if (out && typeof out === "object" && "__text" in out) return { status: 200, body: null, text: (out as { __text: string }).__text };
      if (out && typeof out === "object" && "__status" in out) {
        const o = out as { __status: number; body: unknown };
        return { status: o.__status, body: o.body };
      }
      return { status: 200, body: out };
    } catch (err) {
      if (err instanceof HttpError) {
        if (writes && ctx.side.length) {
          const kept = cloneDb(base);
          for (const apply of ctx.side) apply(kept);
          commitDb(kept);
        } else if (!writes && ctx.dirty) {
          commitDb(base);
        }
      }
      throw err;
    }
  } catch (err) {
    if (err instanceof HttpError) return { status: err.status, body: err.body };
    console.error("[mock api]", err);
    return { status: 500, body: { detail: "The server could not complete the request." } };
  }
}


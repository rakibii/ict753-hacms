/**
 * Request context for the mock API.
 *
 * Every write runs on a copy of the database and is committed only if the
 * handler finishes, so a rejected request writes nothing (like a database
 * transaction). Audit entries for denied or rejected requests are kept
 * either way, because the attempt itself must be traceable.
 */
import type { AuditEvent, FollowUp, HistoryEvent, Reminder, Tone } from "../types";
import { HOUR } from "../time";
import { invalidate, reminderFor } from "./domain";
import { may } from "./rbac";
import type { MockDB, MockSession, StoredUser } from "./state";

export class HttpError extends Error {
  constructor(
    public status: number,
    public body: Record<string, unknown>,
  ) {
    super(String(body.detail ?? status));
  }
}

export interface MockRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: Record<string, unknown>;
  token: string | null;
}

export interface Ctx {
  db: MockDB;
  user: StoredUser;
  session: MockSession;
  nowMs: number;
  nowIso: string;
  /** Writes that must survive even when the request fails (audit of denials). */
  side: ((db: MockDB) => void)[];
  /** Set when a read-only request wrote something that must be saved. */
  dirty: boolean;
}

export type Handler = (ctx: Ctx, params: Record<string, string>, req: MockRequest) => unknown;

export function fail(status: number, detail: string, extra: Record<string, unknown> = {}): never {
  throw new HttpError(status, { detail, ...extra });
}

type AuditInput = Omit<AuditEvent, "id" | "at" | "userId"> & { userId?: number | null };

/** Record an audit entry. persist: keep it even if the request fails. */
export function audit(ctx: Ctx, entry: AuditInput, persist = false): AuditEvent {
  const write = (db: MockDB): AuditEvent => {
    const ev: AuditEvent = {
      id: ++db.seq.audit,
      at: ctx.nowIso,
      userId: entry.userId === undefined ? ctx.user.id : entry.userId,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId,
      outcome: entry.outcome,
      clinicId: entry.clinicId,
    };
    if (entry.detail) ev.detail = entry.detail;
    db.audit.push(ev);
    return ev;
  };
  const ev = write(ctx.db);
  ctx.dirty = true;
  if (persist) ctx.side.push((db) => void write(db));
  return ev;
}

/**
 * Refuse with 403 and log the attempt. The message names no detail of the
 * record, so a refusal does not leak what exists.
 */
export function deny(ctx: Ctx, action: string, entity: string, entityId: string | number | null, clinicId: number | null): never {
  const ev = audit(ctx, { action, entity, entityId: entityId == null ? null : String(entityId), outcome: "denied", clinicId, detail: { reason: "role or clinic scope" } }, true);
  throw new HttpError(403, { detail: "not permitted", audit: { action, at: ev.at } });
}

export function requirePerm(
  ctx: Ctx,
  permission: string,
  scope: { clinicId?: number | null; providerId?: number | null } = {},
  entity = "request",
  entityId: string | number | null = null,
): void {
  if (!may(ctx.user, permission, scope)) deny(ctx, permission, entity, entityId, scope.clinicId ?? null);
}

export function addEvent(ctx: Ctx, appointmentId: number, label: string, tone: Tone, detail?: string): HistoryEvent {
  const ev: HistoryEvent = { id: ++ctx.db.seq.event, appointmentId, at: ctx.nowIso, byUserId: ctx.user.id, label, tone };
  if (detail) ev.detail = detail;
  ctx.db.events.push(ev);
  return ev;
}

/** Queue a simulated reminder, or record it as skipped when the appointment is too close. */
export function queueReminder(ctx: Ctx, appointmentId: number, startMs: number, channel: Reminder["channel"]): Reminder {
  const sendAtMs = startMs - ctx.db.settings.reminderHours * HOUR;
  const r: Reminder = {
    id: ++ctx.db.seq.reminder,
    appointmentId,
    channel,
    createdAt: ctx.nowIso,
    sendAt: new Date(sendAtMs).toISOString(),
    status: sendAtMs >= ctx.nowMs ? "queued" : "skipped",
    attempts: 0,
  };
  ctx.db.reminders = ctx.db.reminders.filter((x) => x.appointmentId !== appointmentId);
  ctx.db.reminders.push(r);
  invalidate(ctx.db);
  return r;
}

export function withdrawReminder(ctx: Ctx, appointmentId: number): Reminder | undefined {
  const r = reminderFor(ctx.db, appointmentId);
  if (r && r.status === "queued") {
    r.status = "withdrawn";
    r.changedAt = ctx.nowIso;
  }
  return r;
}

export function addFollowUp(ctx: Ctx, appointmentId: number, clinicId: number, reason: FollowUp["reason"]): FollowUp {
  const open = ctx.db.followUps.find((f) => f.appointmentId === appointmentId && !f.closedAt);
  if (open) {
    open.reason = reason;
    return open;
  }
  const f: FollowUp = { id: ++ctx.db.seq.followUp, appointmentId, clinicId, reason, addedAt: ctx.nowIso };
  ctx.db.followUps.push(f);
  return f;
}

export function num(v: unknown, name: string): number {
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) fail(422, `${name} is required.`);
  return n;
}

export function str(v: unknown, name: string, { optional = false, max = 500 } = {}): string {
  if (v == null || v === "") {
    if (optional) return "";
    fail(422, `${name} is required.`);
  }
  if (typeof v !== "string") fail(422, `${name} must be text.`);
  if (v.length > max) fail(422, `${name} must be ${max} characters or fewer.`);
  return v.trim();
}

export function bool(v: unknown): boolean {
  return v === true || v === "true";
}

/**
 * Role-based access control for the mock API.
 *
 * Mirrors backend/app/rbac.py, including the three permissions the Users and
 * roles design added (service:manage, masterdata:manage, settings:manage).
 * The interface also hides what a role cannot do, but that is convenience
 * only: every request is checked here, the way the API checks it.
 */
import type { Role } from "../types";

const ALL: Role[] = ["reception", "clinic_manager", "provider", "administrator"];
const DESK: Role[] = ["reception", "clinic_manager", "administrator"];
const MANAGE: Role[] = ["clinic_manager", "administrator"];
const ADMIN: Role[] = ["administrator"];

/** Shown in the permission matrix, in this order. */
export const MATRIX: { permission: string; label: string; roles: Role[] }[] = [
  { permission: "appointment:create", label: "Create appointment", roles: DESK },
  { permission: "appointment:update", label: "Reschedule or cancel", roles: DESK },
  { permission: "attendance:record", label: "Record attendance", roles: ALL },
  { permission: "roster:manage", label: "Manage rosters", roles: MANAGE },
  { permission: "service:manage", label: "Manage services", roles: MANAGE },
  { permission: "analytics:read", label: "Read analytics", roles: MANAGE },
  { permission: "scenario:run", label: "Run scenarios", roles: MANAGE },
  { permission: "user:manage", label: "Manage users", roles: ADMIN },
  { permission: "masterdata:manage", label: "Clinics and providers", roles: ADMIN },
  { permission: "settings:manage", label: "Policy settings", roles: ADMIN },
  { permission: "audit:read", label: "Read audit log", roles: ADMIN },
];

/** Read permissions that every screen needs but the matrix does not list. */
const READS: Record<string, Role[]> = {
  "appointment:read": ALL,
  "dashboard:read": DESK,
  "patient:read": DESK,
  "patient:create": DESK,
  "reminder:read": DESK,
  "reminder:manage": DESK,
  "followup:manage": DESK,
  "calendar:read": ALL,
  "session:read": ["provider"],
};

export const PERMISSIONS: Record<string, Role[]> = {
  ...Object.fromEntries(MATRIX.map((m) => [m.permission, m.roles])),
  ...READS,
};

export interface Actor {
  role: Role;
  clinicId: number | null;
  providerId: number | null;
}

export function hasPermission(role: Role, permission: string): boolean {
  return (PERMISSIONS[permission] ?? []).includes(role);
}

/** An administrator works across clinics; everyone else is confined to one clinic. */
export function inScope(actor: Actor, clinicId: number | null | undefined): boolean {
  if (actor.role === "administrator" || clinicId == null) return true;
  return actor.clinicId === clinicId;
}

/**
 * The decision the API makes on every request. A provider may act only on
 * their own appointments.
 */
export function may(actor: Actor, permission: string, scope: { clinicId?: number | null; providerId?: number | null } = {}): boolean {
  if (!hasPermission(actor.role, permission)) return false;
  if (!inScope(actor, scope.clinicId)) return false;
  if (actor.role === "provider" && scope.providerId != null && actor.providerId !== scope.providerId) return false;
  return true;
}

/**
 * The mock database: one JSON document kept in localStorage, so every open
 * tab sees the same data. That is what lets two tabs race for the same slot
 * and get a genuine 409 (acceptance scenario 1).
 *
 * The data resets each day, because the synthetic schedule is generated
 * around today's date. The keys carry the build's name, so this build never
 * reads data that another HACMS build left in the same browser.
 */
import type { Appointment, AuditEvent, Clinic, FollowUp, HistoryEvent, Leave, PolicySettings, Provider, Reminder, Roster, Service, User } from "../types";
import { dayKey, now } from "../time";

export const DB_VERSION = 3;
const STORAGE_KEY = "hacms-m70.mock-db";
const SESSION_KEY = "hacms-m70.mock-sessions";
const CHANNEL = "hacms-m70-mock";

export type StoredUser = User & { password: string };

export interface MockSession {
  token: string;
  userId: number;
  createdAt: string;
  lastSeenAt: string;
}

export interface MockDB {
  version: number;
  anchorDay: string;
  createdAt: string;
  seq: {
    appointment: number;
    event: number;
    reminder: number;
    followUp: number;
    audit: number;
    leave: number;
    user: number;
    clinic: number;
    provider: number;
    service: number;
  };
  patientCount: number;
  clinics: Clinic[];
  services: Service[];
  providers: Provider[];
  rosters: Roster[];
  leave: Leave[];
  appointments: Appointment[];
  events: HistoryEvent[];
  reminders: Reminder[];
  followUps: FollowUp[];
  users: StoredUser[];
  audit: AuditEvent[];
  settings: PolicySettings;
  demo: { raceNextBooking: boolean };
}

type Seeder = (today: Date) => MockDB;
let seeder: Seeder | null = null;
let cache: MockDB | null = null;
const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;

export function registerSeeder(fn: Seeder): void {
  seeder = fn;
}

function hasStorage(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
  } catch {
    return false;
  }
}

function notify(): void {
  listeners.forEach((fn) => fn());
}

function ensureChannel(): void {
  if (channel || typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = () => {
    cache = null;
    notify();
  };
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY) {
      cache = null;
      notify();
    }
  });
}

function fresh(): MockDB {
  if (!seeder) throw new Error("mock seeder not registered");
  return seeder(now());
}

/** The current database, seeding it when it is missing or from another day. */
export function loadDb(): MockDB {
  ensureChannel();
  const today = dayKey(now());
  if (cache && cache.anchorDay === today) return cache;

  if (hasStorage()) {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as MockDB;
        if (parsed.version === DB_VERSION && parsed.anchorDay === today) {
          cache = parsed;
          return cache;
        }
      }
    } catch {
      // unreadable or partial document: fall through and reseed
    }
  }

  cache = fresh();
  persist(cache, false);
  return cache;
}

function persist(db: MockDB, broadcast = true): void {
  if (!hasStorage()) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // Storage full or blocked: the mock keeps working in memory for this tab.
  }
  if (broadcast) channel?.postMessage("changed");
}

/** Replace the database after a successful write. */
export function commitDb(db: MockDB): void {
  cache = db;
  persist(db);
  notify();
}

export function resetDb(): MockDB {
  cache = fresh();
  persist(cache);
  notify();
  return cache;
}

/** Subscribe to changes made in this tab or any other. */
export function subscribeDb(fn: () => void): () => void {
  ensureChannel();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function cloneDb(db: MockDB): MockDB {
  return typeof structuredClone === "function" ? structuredClone(db) : (JSON.parse(JSON.stringify(db)) as MockDB);
}

/* ------------------------------------------------------------------ sessions
 * Kept apart from the main document so that touching a session on every read
 * does not rewrite (and re-broadcast) the whole database.
 */
let memorySessions: MockSession[] = [];

export function loadSessions(): MockSession[] {
  if (!hasStorage()) return memorySessions;
  try {
    return JSON.parse(window.localStorage.getItem(SESSION_KEY) ?? "[]") as MockSession[];
  } catch {
    return [];
  }
}

export function saveSessions(list: MockSession[]): void {
  if (!hasStorage()) {
    memorySessions = list;
    return;
  }
  try {
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(list));
  } catch {
    memorySessions = list;
  }
}

/** Tests only: drop the in-memory copies. */
export function _resetCacheForTests(): void {
  cache = null;
  memorySessions = [];
}

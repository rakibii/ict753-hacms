/**
 * The one place the interface talks to the API.
 *
 * NEXT_PUBLIC_API_MODE=mock (default) answers every request from the in-browser
 * mock API, with a short delay so loading states are visible. "live" sends the
 * same requests to the FastAPI service with a bearer token.
 */
import type { SessionUser } from "../types";
import { setNow } from "../time";

export const API_MODE: "mock" | "live" = process.env.NEXT_PUBLIC_API_MODE === "live" ? "live" : "mock";
const BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: Record<string, unknown>,
  ) {
    super(ApiError.describe(status, body));
  }

  static describe(status: number, body: Record<string, unknown>): string {
    const d = body?.detail;
    if (typeof d === "string") return d;
    // FastAPI validation errors arrive as a list.
    if (Array.isArray(d))
      return d
        .map((x) => (x as { msg?: string }).msg ?? "")
        .filter(Boolean)
        .join(" ");
    if (status === 0) return "The server did not respond. Nothing was changed.";
    return `The request failed (${status}).`;
  }

  get detail(): string {
    return this.message;
  }

  get field(): string | undefined {
    return typeof this.body?.field === "string" ? (this.body.field as string) : undefined;
  }
}

/* ------------------------------------------------------------------ session storage */

const TOKEN_KEY = "hacms.token";
const USER_KEY = "hacms.user";

function stores(): Storage[] {
  if (typeof window === "undefined") return [];
  return [window.sessionStorage, window.localStorage];
}

export function getToken(): string | null {
  for (const s of stores()) {
    const t = s.getItem(TOKEN_KEY);
    if (t) return t;
  }
  return null;
}

export function storedUser(): SessionUser | null {
  for (const s of stores()) {
    const raw = s.getItem(USER_KEY);
    if (raw) {
      try {
        return JSON.parse(raw) as SessionUser;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** "Keep me signed in" keeps the token after the browser closes; otherwise it lasts for the tab. */
export function saveSession(token: string, user: SessionUser, remember: boolean): void {
  clearSession();
  const s = remember ? window.localStorage : window.sessionStorage;
  s.setItem(TOKEN_KEY, token);
  s.setItem(USER_KEY, JSON.stringify(user));
}

/** The account changed (a new password); keep the stored copy in step. */
export function updateStoredUser(user: SessionUser): void {
  for (const s of stores()) if (s.getItem(TOKEN_KEY)) s.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession(): void {
  for (const s of stores()) {
    s.removeItem(TOKEN_KEY);
    s.removeItem(USER_KEY);
  }
}

/* ------------------------------------------------------------------ auth problems */

type AuthListener = (status: 401 | 403, error: ApiError) => void;
const authListeners = new Set<AuthListener>();

/** The app shell listens here: 401 returns to Sign in, 403 opens Access denied. */
export function onAuthProblem(fn: AuthListener): () => void {
  authListeners.add(fn);
  return () => {
    authListeners.delete(fn);
  };
}

/* ------------------------------------------------------------------ live API: clock and changes */

export interface ServerInfo {
  /** The API's demonstration tools are switched on. */
  demoTools: boolean;
  /** The day the synthetic data was generated for. */
  seededFor: string | null;
}

let serverInfo: ServerInfo = { demoTools: false, seededFor: null };

export function getServerInfo(): ServerInfo {
  return serverInfo;
}

/**
 * Live mode: take the time from the API, so "today" in the interface is the day the
 * server's rules use (the server's clock may be pinned for a demonstration).
 */
export async function syncWithServer(): Promise<ServerInfo> {
  if (API_MODE !== "live" || typeof window === "undefined") return serverInfo;
  try {
    const sent = Date.now();
    const res = await fetch(`${BASE_URL}/health`, { headers: { Accept: "application/json" } });
    const body = (await res.json()) as { now?: string; demoTools?: boolean; seededFor?: string | null };
    const received = Date.now();
    if (body.now) setNow(new Date(new Date(body.now).getTime() + (received - sent) / 2));
    serverInfo = { demoTools: Boolean(body.demoTools), seededFor: body.seededFor ?? null };
  } catch {
    // the API is unreachable; requests will say so where it matters
  }
  return serverInfo;
}

const CHANGE_CHANNEL = "hacms-live";
const changeListeners = new Set<() => void>();
let changeChannel: BroadcastChannel | null = null;

function channel(): BroadcastChannel | null {
  if (!changeChannel && typeof window !== "undefined" && typeof BroadcastChannel !== "undefined") {
    changeChannel = new BroadcastChannel(CHANGE_CHANNEL);
    changeChannel.onmessage = () => changeListeners.forEach((fn) => fn());
  }
  return changeChannel;
}

/** Live mode: run fn when this tab or another one changes data through the API. */
export function onDataChange(fn: () => void): () => void {
  channel();
  changeListeners.add(fn);
  return () => {
    changeListeners.delete(fn);
  };
}

function announceChange(): void {
  channel()?.postMessage("changed");
  changeListeners.forEach((fn) => fn());
}

/* ------------------------------------------------------------------ requests */

interface RawResponse {
  status: number;
  body: unknown;
  text?: string;
}

async function send(method: string, path: string, body?: unknown): Promise<RawResponse> {
  const token = getToken();
  if (API_MODE === "mock") {
    const { handle } = await import("../mock/server");
    await new Promise((r) => setTimeout(r, 90 + Math.random() * 160));
    return handle({ method, path, body, token });
  }
  const res = await fetch(BASE_URL + path, {
    method,
    headers: {
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get("content-type") ?? "";
  if (res.status === 204) return { status: 204, body: null };
  if (type.includes("application/json")) return { status: res.status, body: await res.json() };
  return { status: res.status, body: null, text: await res.text() };
}

export interface RequestOptions {
  /** Handle a 403 in the page instead of opening Access denied. */
  quiet403?: boolean;
}

export async function request<T>(method: string, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
  let res: RawResponse;
  try {
    res = await send(method, path, body);
  } catch {
    throw new ApiError(0, { detail: "The server did not respond. Nothing was changed." });
  }
  if (res.status >= 400) {
    const err = new ApiError(res.status, (res.body as Record<string, unknown>) ?? {});
    if (res.status === 401 && path !== "/auth/login") authListeners.forEach((fn) => fn(401, err));
    if (res.status === 403 && !options.quiet403) authListeners.forEach((fn) => fn(403, err));
    throw err;
  }
  if (API_MODE === "live" && method !== "GET") announceChange();
  return (res.text ?? res.body) as T;
}

export const api = {
  get: <T>(path: string, o?: RequestOptions) => request<T>("GET", path, undefined, o),
  post: <T>(path: string, body: unknown = {}, o?: RequestOptions) => request<T>("POST", path, body, o),
  patch: <T>(path: string, body: unknown, o?: RequestOptions) => request<T>("PATCH", path, body, o),
  put: <T>(path: string, body: unknown, o?: RequestOptions) => request<T>("PUT", path, body, o),
};

/** Build a query string, dropping empty values. */
export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Save text (a CSV export) as a download. */
export function downloadText(filename: string, text: string, type = "text/csv"): void {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

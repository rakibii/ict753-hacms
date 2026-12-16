"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { LoginResult, Role, SessionUser } from "./types";
import { api, clearSession, saveSession, storedUser, syncWithServer, updateStoredUser } from "./api/client";

interface SessionValue {
  user: SessionUser | null;
  ready: boolean;
  signIn: (email: string, password: string, remember: boolean) => Promise<SessionUser>;
  signOut: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<SessionUser>;
  forget: () => void;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    // With the real API, take its clock first, so "today" matches the server's rules.
    syncWithServer().finally(() => {
      if (!active) return;
      setUser(storedUser());
      setReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string, remember: boolean) => {
    const res = await api.post<LoginResult>("/auth/login", { email, password });
    saveSession(res.token, res.user, remember);
    setUser(res.user);
    return res.user;
  }, []);

  const signOut = useCallback(async () => {
    try {
      await api.post("/auth/logout");
    } catch {
      // signing out locally is enough if the server is unreachable
    }
    clearSession();
    setUser(null);
  }, []);

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    const updated = await api.post<SessionUser>("/auth/password", { currentPassword, newPassword });
    updateStoredUser(updated);
    setUser(updated);
    return updated;
  }, []);

  /** Drop the local session without calling the server (after a 401). */
  const forget = useCallback(() => {
    clearSession();
    setUser(null);
  }, []);

  const value = useMemo(() => ({ user, ready, signIn, signOut, changePassword, forget }), [user, ready, signIn, signOut, changePassword, forget]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}

/** The signed-in user; only call inside the app shell, which guarantees one. */
export function useUser(): SessionUser {
  const { user } = useSession();
  if (!user) throw new Error("no signed-in user");
  return user;
}

export function homeFor(role: Role): string {
  if (role === "provider") return "/my-sessions";
  if (role === "administrator") return "/admin/users";
  return "/dashboard";
}

/** Where someone goes after signing in: to choose a password first if they are on a one-time one. */
export function startFor(user: SessionUser, next?: string | null): string {
  if (user.mustChangePassword) return "/password";
  return next && next.startsWith("/") && !next.startsWith("//") && next !== "/login" ? next : homeFor(user.role);
}

/** The small label above each page title, e.g. "Reception · Woy Woy". */
export function eyebrowFor(user: SessionUser, section?: string): string {
  const base =
    user.role === "reception"
      ? `Reception · ${user.clinicShort ?? ""}`
      : user.role === "clinic_manager"
        ? "Clinic manager"
        : user.role === "provider"
          ? "Provider"
          : "Administration";
  return section ? `${base} · ${section}` : base;
}

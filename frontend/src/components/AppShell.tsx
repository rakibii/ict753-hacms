"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { API_MODE, api, getServerInfo, onAuthProblem } from "@/lib/api/client";
import { ROLE_LABEL } from "@/lib/format";
import { takeFlash } from "@/lib/flash";
import { NAV, activeHref } from "@/lib/nav";
import { useSession } from "@/lib/session";
import { IconMenu, IconPulse } from "./icons";
import { Toast } from "./ui";

export const DENIED_KEY = "hacms.denied";

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="brand" aria-label="HACMS home">
      <span className="brand-mark">
        <IconPulse stroke="#fff" />
      </span>
      <span className="brand-name">HACMS</span>
    </Link>
  );
}

function DemoTools({ canTryDenied }: { canTryDenied: boolean }) {
  const [open, setOpen] = useState(false);
  const [race, setRace] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open)
      api
        .get<{ raceNextBooking: boolean }>("/demo/state")
        .then((s) => setRace(s.raceNextBooking))
        .catch(() => undefined);
  }, [open]);

  const toggleRace = async () => {
    const s = await api.post<{ raceNextBooking: boolean }>("/demo/race", { on: !race });
    setRace(s.raceNextBooking);
  };
  const reset = async () => {
    setBusy(true);
    try {
      await api.post("/demo/reset");
    } finally {
      window.location.reload();
    }
  };
  const tryDenied = async () => {
    setBusy(true);
    try {
      const { id } = await api.get<{ id: number }>("/demo/other-clinic-appointment");
      await api.post(`/appointments/${id}/cancel`, { reason: "Patient request" });
    } catch {
      // the 403 opens Access denied through the shell's listener
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="nav-chip" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Demo tools
      </button>
      {open ? (
        <div className="demo-menu" style={{ width: "100%" }}>
          <p>{API_MODE === "mock" ? "Mock API only" : "Demonstration tools"}</p>
          <button type="button" onClick={toggleRace} className={race ? "on" : ""} aria-pressed={race}>
            {race ? "✓ Next booking loses a race (409)" : "Next booking loses a race (409)"}
          </button>
          {canTryDenied ? (
            <button type="button" onClick={tryDenied} disabled={busy}>
              Try to cancel another clinic&apos;s appointment (403)
            </button>
          ) : null}
          <button type="button" onClick={reset} disabled={busy}>
            {busy ? "Working…" : "Reset demo data"}
          </button>
        </div>
      ) : null}
    </>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, ready, signOut, forget } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [flash, setFlashMessage] = useState<string | null>(null);
  // After Sign out, the next person starts on their own home page, not on the page the last one left.
  const signingOut = useRef(false);

  useEffect(() => {
    if (ready && !user && !signingOut.current) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    if (ready && user?.mustChangePassword) router.replace("/password");
  }, [ready, user, router, pathname]);

  useEffect(
    () =>
      onAuthProblem((status, err) => {
        if (status === 401) {
          forget();
          router.replace("/login?reason=expired");
          return;
        }
        if (err.body?.passwordChange) {
          router.replace("/password");
          return;
        }
        const audit = (err.body?.audit ?? {}) as { action?: string; at?: string };
        sessionStorage.setItem(DENIED_KEY, JSON.stringify({ action: audit.action ?? null, at: audit.at ?? new Date().toISOString(), path: window.location.pathname }));
        router.push("/403");
      }),
    [forget, router],
  );

  useEffect(() => {
    setMenuOpen(false);
    const m = takeFlash();
    if (m) {
      setFlashMessage(m);
      const t = setTimeout(() => setFlashMessage(null), 4500);
      return () => clearTimeout(t);
    }
  }, [pathname]);

  if (!ready || !user || user.mustChangePassword) return <div className="boot">Loading HACMS…</div>;

  const active = activeHref(pathname);
  const where = user.clinicShort ?? "all clinics";

  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <div className="nav-inner">
          <div className="nav-head">
            <Brand />
            <button type="button" className="nav-chip nav-toggle" aria-expanded={menuOpen} aria-controls="nav-body" onClick={() => setMenuOpen((o) => !o)}>
              <IconMenu size={14} /> Menu
            </button>
          </div>
          <div id="nav-body" className={`nav-body${menuOpen ? " open" : ""}`}>
            {NAV[user.role].map((group, gi) => (
              <div key={gi} className="nav-links">
                {group.label ? <p className="nav-section">{group.label}</p> : null}
                {group.items.map((item) => (
                  <Link key={item.href} href={item.href} className="nav-link" aria-current={active === item.href ? "page" : undefined}>
                    {item.label}
                  </Link>
                ))}
              </div>
            ))}
            <div className="nav-spacer" />
            <div className="nav-user">
              <p className="nav-user-name">{user.name}</p>
              <p className="nav-user-role">
                {ROLE_LABEL[user.role]} · {where}
              </p>
              <div className="nav-user-actions">
                <button
                  type="button"
                  className="nav-chip"
                  onClick={async () => {
                    signingOut.current = true;
                    await signOut();
                    router.replace("/login");
                  }}
                >
                  Sign out
                </button>
                <Link href="/password" className="nav-chip">
                  Password
                </Link>
                {API_MODE === "mock" || getServerInfo().demoTools ? (
                  <DemoTools key={pathname} canTryDenied={user.role === "reception" || user.role === "clinic_manager"} />
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </nav>
      <main className="main" id="main">
        <div className="page">{children}</div>
      </main>
      {flash ? <Toast>{flash}</Toast> : null}
    </div>
  );
}

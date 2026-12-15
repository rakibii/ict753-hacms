"use client";

/* Screen 01 · Sign in. POST /auth/login. 401 returns here with its own message. */
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type FormEvent } from "react";
import { Brand } from "@/components/AppShell";
import { IconClock } from "@/components/icons";
import { Callout, Pill } from "@/components/ui";
import { API_MODE, ApiError, api } from "@/lib/api/client";
import { ROLE_LABEL } from "@/lib/format";
import { SCREENS_HERE, SCREENS_TOTAL } from "@/lib/milestone";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "@/lib/mock/reference";
import { homeFor, useSession } from "@/lib/session";
import type { Role } from "@/lib/types";

interface DemoAccounts {
  password: string;
  accounts: { email: string; name: string; role: Role; clinic: string }[];
}

/** The demonstration accounts: built in for the mock API, asked of the real API (only while its demo tools are on). */
function useDemoAccounts(): DemoAccounts | null {
  const [live, setLive] = useState<DemoAccounts | null>(null);
  useEffect(() => {
    if (API_MODE !== "live") return;
    api
      .get<DemoAccounts>("/auth/demo-accounts")
      .then(setLive)
      .catch(() => setLive(null));
  }, []);
  return API_MODE === "mock" ? { password: DEMO_PASSWORD, accounts: DEMO_ACCOUNTS } : live;
}

function SignInForm() {
  const { signIn, user, ready } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const expired = params.get("reason") === "expired";
  const next = params.get("next");
  const demo = useDemoAccounts();

  useEffect(() => {
    if (ready && user && !expired) router.replace(next && next.startsWith("/") ? next : homeFor(user.role));
  }, [ready, user, router, next, expired]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError("Enter your work email and password.");
      return;
    }
    setPending(true);
    try {
      const u = await signIn(email.trim(), password, remember);
      router.replace(next && next.startsWith("/") && next !== "/login" ? next : homeFor(u.role));
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Sign-in failed. Try again.");
      setPending(false);
    }
  };

  return (
    <form className="signin-form" onSubmit={submit} noValidate>
      <div className="signin-brand">
        <Brand href="/login" />
      </div>
      <p className="eyebrow">Staff access</p>
      <h1 className="signin-title">Sign in</h1>
      <p className="signin-sub">Healthcare Appointment and Capacity Management System</p>
      <p style={{ margin: "-12px 0 26px" }}>
        <Pill tone="amber">
          70% milestone build · {SCREENS_HERE} of {SCREENS_TOTAL} screens
        </Pill>
      </p>

      {expired && !error ? (
        <div className="callout callout-field mb-20" role="status">
          <IconClock size={17} />
          <p>Your session ended. Sign in again to continue.</p>
        </div>
      ) : null}
      {error ? (
        <div className="mb-20">
          <Callout tone="error" role="alert">
            {error}
          </Callout>
        </div>
      ) : null}

      <div className="field">
        <label className="field-label" htmlFor="email">
          Work email
        </label>
        <input id="email" className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="password">
          Password
        </label>
        <input id="password" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      <div className="row-between" style={{ alignItems: "flex-start", margin: "4px 0 28px" }}>
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span>Keep me signed in</span>
        </label>
        <span className="muted" style={{ fontSize: 13.5, textAlign: "right", maxWidth: 190 }}>
          Forgot password? Ask your administrator.
        </span>
      </div>
      <button type="submit" className="btn btn-primary btn-block" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
      <p className="signin-note">Your role decides what you can see and change. Every request is checked on the server, not only in this interface.</p>

      {demo ? (
        <details className="demo-accounts">
          <summary>Demonstration accounts{API_MODE === "mock" ? " (mock API)" : ""}</summary>
          <ul>
            {demo.accounts.map((a) => (
              <li key={a.email}>
                <button
                  type="button"
                  onClick={() => {
                    setEmail(a.email);
                    setPassword(demo.password);
                    setError(null);
                  }}
                >
                  <span>
                    <strong style={{ fontWeight: 500 }}>{a.name}</strong>
                    <span className="table-sub">{a.email}</span>
                  </span>
                  <span className="muted" style={{ textAlign: "right" }}>
                    {ROLE_LABEL[a.role]}
                    <span className="table-sub">{a.clinic}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="muted" style={{ fontSize: 12, margin: "0 16px 14px" }}>
            Every demonstration account uses the password <span className="mono">{demo.password}</span>.
          </p>
        </details>
      ) : null}
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="signin">
      <div className="signin-form-side">
        <Suspense fallback={null}>
          <SignInForm />
        </Suspense>
      </div>
      <aside className="signin-dark" aria-label="About HACMS">
        <div>
          <p className="eyebrow">Why this exists</p>
          <p className="signin-quote">A consultation slot is perishable. Once the time passes unused the capacity is gone — but the clinician has still been rostered and paid.</p>
          <div className="signin-figs">
            <div>
              <p className="signin-fig">23%</p>
              <p className="signin-fig-note">average no-show rate across 105 studies</p>
            </div>
            <div>
              <p className="signin-fig">$114k</p>
              <p className="signin-fig-note">yearly cost of non-attendance at one Australian clinic</p>
            </div>
          </div>
          <p className="signin-legal">
            Synthetic data only — no real patient records,
            <br />
            no live clinical integration
          </p>
        </div>
      </aside>
    </div>
  );
}

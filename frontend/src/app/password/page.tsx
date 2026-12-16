"use client";

/* Screen 01, continued · Choose your own password. POST /auth/password. Required after a one-time password. */
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Brand } from "@/components/AppShell";
import { ButtonLink, Callout, Field } from "@/components/ui";
import { ApiError } from "@/lib/api/client";
import { setFlash } from "@/lib/flash";
import { homeFor, useSession } from "@/lib/session";

export default function PasswordPage() {
  const { user, ready, changePassword, signOut, forget } = useSession();
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (ready && !user) router.replace("/login");
  }, [ready, user, router]);
  if (!ready || !user) return <div className="boot">Loading HACMS…</div>;
  const oneTime = user.mustChangePassword;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next !== again) {
      setErrors({ again: "The two new passwords are not the same." });
      return;
    }
    setErrors({});
    setPending(true);
    try {
      const updated = await changePassword(current, next);
      setFlash("Your password is changed.");
      router.replace(homeFor(updated.role));
    } catch (err) {
      setPending(false);
      if (err instanceof ApiError && err.status === 401) {
        // Too many wrong guesses: the account is locked and its sessions have ended.
        forget();
        router.replace("/login?reason=expired");
      } else if (err instanceof ApiError) setErrors({ [err.field ?? "form"]: err.detail });
      else setErrors({ form: "The password could not be changed. Try again." });
    }
  };

  return (
    <div className="signin">
      <main className="signin-form-side">
        <form className="signin-form" onSubmit={submit} noValidate>
          <div className="signin-brand">
            <Brand href="/" />
          </div>
          <p className="eyebrow">{user.name}</p>
          <h1 className="signin-title">{oneTime ? "Choose your password" : "Change your password"}</h1>
          <p className="signin-sub">{oneTime ? "You signed in with a one-time password. Replace it to continue." : user.email}</p>
          {errors.form ? (
            <div className="mb-20">
              <Callout tone="error" role="alert">
                {errors.form}
              </Callout>
            </div>
          ) : null}
          <input type="text" name="username" autoComplete="username" value={user.email} readOnly hidden />
          <Field label={oneTime ? "One-time password" : "Current password"} htmlFor="current" error={errors.currentPassword}>
            <input
              id="current"
              className={`input${errors.currentPassword ? " invalid" : ""}`}
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </Field>
          <Field label="New password" htmlFor="new" hint="At least 10 characters" error={errors.newPassword}>
            <input id="new" className={`input${errors.newPassword ? " invalid" : ""}`} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          </Field>
          <Field label="New password again" htmlFor="again" error={errors.again}>
            <input id="again" className={`input${errors.again ? " invalid" : ""}`} type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          </Field>
          <div className="actions">
            <button type="submit" className="btn btn-primary btn-grow" disabled={pending}>
              {pending ? "Saving…" : "Save password"}
            </button>
            {oneTime ? (
              <button type="button" className="btn btn-secondary" onClick={signOut}>
                Sign out
              </button>
            ) : (
              <ButtonLink href={homeFor(user.role)} variant="secondary">
                Cancel
              </ButtonLink>
            )}
          </div>
        </form>
      </main>
      <aside className="signin-dark" aria-label="How passwords are kept">
        <div>
          <p className="eyebrow">How passwords are kept</p>
          <p className="signin-quote">Only you know your password. The database keeps a scrambled form of it that cannot be turned back.</p>
          <p className="signin-fig-note">Saving a new password signs you out everywhere else. Wrong guesses count as failed sign-ins, so too many of them lock the account.</p>
        </div>
      </aside>
    </div>
  );
}

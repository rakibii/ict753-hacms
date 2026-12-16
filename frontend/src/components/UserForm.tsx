"use client";

/*
 * Screen 23 · Add or edit user. POST, PATCH /users; POST /users/{id}/reset-password;
 * POST /users/{id}/disable. The edit version adds Reset password and Disable account.
 */
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { IconCheck, IconLock } from "@/components/icons";
import { ButtonLink, Callout, Card, CardTitle, Field, PageHeader } from "@/components/ui";
import { ApiError, api } from "@/lib/api/client";
import { ROLE_LABEL, fmtDateTimeYear } from "@/lib/format";
import { setFlash } from "@/lib/flash";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import type { ClinicView, ProviderView, Role, UserView } from "@/lib/types";

const ROLES: { role: Role; desc: string; can: string[] }[] = [
  {
    role: "reception",
    desc: "Bookings, check-in and outcomes",
    can: ["Book, reschedule and cancel appointments", "Check in patients and record outcomes", "Work the follow-up list and reminder queue"],
  },
  {
    role: "clinic_manager",
    desc: "Adds rosters, services, analytics",
    can: ["Everything reception can do", "Manage rosters, leave and services", "Read analytics and run scenarios"],
  },
  { role: "provider", desc: "Own sessions; marks attended", can: ["See own sessions, without extra patient detail", "Mark own patients attended"] },
  { role: "administrator", desc: "Users, clinics, settings, audit", can: ["Manage accounts and roles", "Clinics, providers and policy settings", "Read the audit log"] },
];

export function UserForm({ existing }: { existing?: UserView }) {
  const me = useUser();
  const router = useRouter();
  const clinics = useApi<ClinicView[]>("/clinics");
  const providers = useApi<ProviderView[]>("/providers");
  const users = useApi<UserView[]>("/users");
  const [name, setName] = useState(existing?.name ?? "");
  const [email, setEmail] = useState(existing?.email ?? "");
  const [role, setRole] = useState<Role>(existing?.role ?? "reception");
  const [clinicId, setClinicId] = useState<number>(existing?.clinicId ?? 1);
  const [providerId, setProviderId] = useState<number | null>(existing?.providerId ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [secret, setSecret] = useState<{ who: string; password: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const linked = useMemo(() => new Set((users.data ?? []).filter((u) => u.providerId && u.active && u.id !== existing?.id).map((u) => u.providerId)), [users.data, existing]);
  const clinicProviders = (providers.data ?? []).filter((p) => p.clinicId === clinicId && p.active);
  useEffect(() => {
    if (role === "provider" && (!providerId || !clinicProviders.some((p) => p.id === providerId))) {
      setProviderId(clinicProviders.find((p) => !linked.has(p.id))?.id ?? clinicProviders[0]?.id ?? null);
    }
  }, [role, clinicId, clinicProviders, providerId, linked]);

  const save = async () => {
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = "Enter the person's full name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = "Enter a work email such as name@example.test.";
    if (role === "provider" && !providerId) next.providerId = "Link a provider record.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setPending(true);
    const body = { name: name.trim(), email: email.trim(), role, clinicId: role === "administrator" ? null : clinicId, providerId: role === "provider" ? providerId : null };
    try {
      if (existing) {
        await api.patch(`/users/${existing.id}`, body);
        setFlash(`${body.name} saved. The change is in the audit log.`);
        router.push("/admin/users");
      } else {
        const res = await api.post<{ user: UserView; oneTimePassword: string }>("/users", body);
        setSecret({ who: res.user.name, password: res.oneTimePassword });
      }
    } catch (e) {
      if (e instanceof ApiError && e.status !== 403) setErrors({ [e.field ?? "name"]: e.detail });
    } finally {
      setPending(false);
    }
  };

  const reset = async () => {
    if (!existing) return;
    const res = await api.post<{ oneTimePassword: string }>(`/users/${existing.id}/reset-password`);
    setSecret({ who: existing.name, password: res.oneTimePassword });
  };
  const toggleActive = async () => {
    if (!existing) return;
    try {
      await api.post(`/users/${existing.id}/${existing.active ? "disable" : "enable"}`);
      setFlash(`${existing.name} ${existing.active ? "disabled. Their token stops working on the next request." : "enabled."}`);
      router.push("/admin/users");
    } catch (e) {
      if (e instanceof ApiError && e.status !== 403) setNotice(e.detail);
    }
  };

  const chosen = ROLES.find((r) => r.role === role)!;

  if (secret)
    return (
      <>
        <PageHeader eyebrow={eyebrowFor(me, "Users and roles")} title={existing ? "Password reset" : "User created"} sub="Copy the one-time password now. It is not shown again." />
        <div className="grid-main">
          <Card>
            <Callout tone="success" title={existing ? `${secret.who} has a new one-time password` : `${secret.who} can sign in now`}>
              The user must change this password at first sign-in. Give it to them in person, not by email.
            </Callout>
            <p className="field-label" style={{ margin: "22px 0 8px" }}>
              One-time password
            </p>
            <div className="secret">{secret.password}</div>
            <div className="actions">
              <ButtonLink href="/admin/users">Back to users and roles</ButtonLink>
            </div>
          </Card>
        </div>
      </>
    );

  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(me, "Users and roles")}
        title={existing ? `Edit ${existing.name}` : "Add user"}
        sub={existing ? `Created ${fmtDateTimeYear(existing.createdAt)} · ${existing.active ? "active" : "disabled"}` : "The account can sign in as soon as you create it"}
      />
      <div className="grid-main">
        <Card>
          {notice ? (
            <div style={{ marginBottom: 16 }}>
              <Callout tone="error">{notice}</Callout>
            </div>
          ) : null}
          <div className="form-row">
            <Field label="Full name" htmlFor="name" error={errors.name}>
              <input id="name" className={`input${errors.name ? " invalid" : ""}`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Dr Owen Tallis" />
            </Field>
            <Field label="Work email" htmlFor="email" error={errors.email}>
              <input
                id="email"
                className={`input${errors.email ? " invalid" : ""}`}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="o.tallis@example.test"
              />
            </Field>
          </div>
          <fieldset style={{ border: 0, padding: 0, margin: "0 0 18px" }}>
            <legend className="field-label" style={{ marginBottom: 8 }}>
              Role
            </legend>
            <div className="options two">
              {ROLES.map((r) => (
                <label key={r.role} className={`option${role === r.role ? " selected" : ""}`}>
                  <input type="radio" name="role" checked={role === r.role} onChange={() => setRole(r.role)} disabled={existing?.id === me.id && r.role !== "administrator"} />
                  <span>
                    <p className="option-title">{ROLE_LABEL[r.role]}</p>
                    <p className="option-desc">{r.desc}</p>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {role !== "administrator" ? (
            <div className="form-row">
              <Field label="Clinic" htmlFor="clinic">
                <select id="clinic" className="select" value={clinicId} onChange={(e) => setClinicId(Number(e.target.value))}>
                  {clinics.data?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
              {role === "provider" ? (
                <Field label="Linked provider record" htmlFor="provider" error={errors.providerId}>
                  <select id="provider" className="select" value={providerId ?? ""} onChange={(e) => setProviderId(Number(e.target.value))}>
                    {clinicProviders.map((p) => (
                      <option key={p.id} value={p.id} disabled={linked.has(p.id)}>
                        {p.code} — {p.discipline}
                        {linked.has(p.id) ? " (has an account)" : ""}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}
            </div>
          ) : null}
          {role === "provider" ? (
            <p className="muted" style={{ fontSize: 12.5, margin: "-6px 0 18px" }}>
              A provider account sees only the sessions of its linked provider record.
            </p>
          ) : null}
          {!existing ? (
            <div className="callout callout-field">
              <IconLock size={17} />
              <p>A one-time password is shown once after you create the account. The user must change it at first sign-in.</p>
            </div>
          ) : null}
          <div className="actions">
            <button type="button" className="btn btn-primary btn-grow" onClick={save} disabled={pending}>
              {pending ? "Saving…" : existing ? "Save changes" : "Create user"}
            </button>
            <ButtonLink href="/admin/users" variant="secondary">
              Cancel
            </ButtonLink>
          </div>
          {existing ? (
            <div className="actions" style={{ paddingTop: 20, borderTop: "1px solid var(--line-soft)" }}>
              <button type="button" className="btn btn-secondary" onClick={reset}>
                Reset password{existing.failedSignIns >= 5 ? " and unlock" : ""}
              </button>
              {existing.id !== me.id ? (
                <button type="button" className={existing.active ? "btn btn-danger-outline" : "btn btn-secondary"} onClick={toggleActive}>
                  {existing.active ? "Disable account" : "Enable account"}
                </button>
              ) : null}
            </div>
          ) : null}
        </Card>
        <Card>
          <CardTitle>What this role can do</CardTitle>
          <ul className="ticks">
            {chosen.can.map((c) => (
              <li key={c}>
                <IconCheck size={14} />
                <span>{c}</span>
              </li>
            ))}
          </ul>
          <p className="muted" style={{ fontSize: 12.5, margin: "14px 0 0" }}>
            The API checks the same permissions on every request. Every change on this page is written to the audit log.
          </p>
        </Card>
      </div>
    </>
  );
}

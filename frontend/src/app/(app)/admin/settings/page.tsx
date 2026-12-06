"use client";

/* Screen 25 · Policy settings. GET, PATCH /settings. KPI definitions are read-only (fixed in SQL views). */
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { IconArrowRight } from "@/components/icons";
import { Callout, Card, Loader, PageHeader } from "@/components/ui";
import { ApiError, api } from "@/lib/api/client";
import { fmtDateTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import type { PolicySettings, SettingsChange } from "@/lib/types";

type Key = keyof PolicySettings;
const OPTIONS: Record<Key, [string | number, string][]> = {
  lateCancelHours: [
    [12, "12 hours"],
    [24, "24 hours"],
    [48, "48 hours"],
  ],
  bookingWindowWeeks: [
    [4, "4 weeks"],
    [8, "8 weeks"],
    [12, "12 weeks"],
    [16, "16 weeks"],
    [26, "26 weeks"],
  ],
  noShowPromptMinutes: [
    [10, "10 min after start"],
    [15, "15 min after start"],
    [20, "20 min after start"],
    [30, "30 min after start"],
  ],
  reminderChannel: [
    ["sms", "SMS"],
    ["email", "Email"],
  ],
  reminderHours: [
    [24, "24 hours"],
    [48, "48 hours"],
    [72, "72 hours"],
  ],
  reminderRetry: [
    ["none", "Never"],
    ["once_1h", "Once, after 1 hour"],
    ["twice_1h", "Twice, an hour apart"],
  ],
  idleSignOutMinutes: [
    [15, "15 minutes"],
    [30, "30 minutes"],
    [60, "60 minutes"],
  ],
  lockAfterFailedSignIns: [
    [3, "3 attempts"],
    [5, "5 attempts"],
    [10, "10 attempts"],
  ],
};

const GROUPS: { title: string; items: { key: Key; label: string; help: string }[] }[] = [
  {
    title: "Appointments",
    items: [
      { key: "lateCancelHours", label: "Late-cancellation notice", help: "Cancelling inside this period is recorded as Late cancelled." },
      { key: "bookingWindowWeeks", label: "Booking window", help: "How far ahead reception can book." },
      { key: "noShowPromptMinutes", label: "No-show prompt", help: "Reception is asked to record an outcome. Nothing is marked automatically." },
    ],
  },
  {
    title: "Reminders (simulated)",
    items: [
      { key: "reminderChannel", label: "Default channel", help: "Used when a booking does not choose one." },
      { key: "reminderHours", label: "Send before appointment", help: "Skipped, and logged, if the booking is closer than this." },
      { key: "reminderRetry", label: "Retry failed reminders", help: "No message ever leaves the system." },
    ],
  },
  {
    title: "Sign-in and sessions",
    items: [
      { key: "idleSignOutMinutes", label: "Sign out after inactivity", help: "The next request returns 401 and the user signs in again." },
      { key: "lockAfterFailedSignIns", label: "Lock after failed sign-ins", help: "An administrator unlocks the account." },
    ],
  },
];

const KPI_DEFS: [string, string][] = [
  ["No-show rate", "No-show appointments ÷ eligible scheduled appointments."],
  ["Eligible", "Attended, no-show and late-cancelled. Cancellations made with notice are left out."],
  ["Utilisation", "Occupied appointment minutes ÷ available appointment minutes."],
  ["Unused capacity", "Available minus occupied appointment minutes."],
  ["Cancellation rate", "Cancelled and late-cancelled ÷ all scheduled appointments."],
  ["Median lead time", "Median days from booking to appointment."],
  ["Average delay", "Minutes from scheduled start to being seen, only where arrival is recorded."],
  ["Unserved demand", "Booking requests with no slot offered within 14 days."],
];

function Row({ label, help, children }: { label: string; help: string; children: ReactNode }) {
  return (
    <div className="row-between" style={{ padding: "14px 0", borderTop: "1px solid var(--line-soft)", alignItems: "center", flexWrap: "nowrap" }}>
      <div>
        <p style={{ margin: 0, fontWeight: 500 }}>{label}</p>
        <p className="muted" style={{ margin: "2px 0 0", fontSize: 12.5 }}>
          {help}
        </p>
      </div>
      {children}
    </div>
  );
}

export default function SettingsPage() {
  const user = useUser();
  const state = useApi<PolicySettings>("/settings");
  const changes = useApi<SettingsChange[]>("/settings/changes");
  const [draft, setDraft] = useState<PolicySettings | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (state.data && !draft) setDraft(state.data);
  }, [state.data, draft]);

  const dirty = draft && state.data && (Object.keys(draft) as Key[]).some((k) => draft[k] !== state.data![k]);

  const save = async () => {
    if (!draft) return;
    setPending(true);
    setError(null);
    try {
      const res = await api.patch<{ settings: PolicySettings; changed: string[] }>("/settings", draft);
      state.setData(res.settings);
      setDraft(res.settings);
      changes.reload();
      setMessage(res.changed.length ? `${res.changed.length} setting${res.changed.length === 1 ? "" : "s"} saved and written to the audit log.` : "Nothing changed.");
    } catch (e) {
      if (e instanceof ApiError && e.status !== 403) setError(e.detail);
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title="Policy settings"
        sub="Apply to all clinics. Every change is written to the audit log."
        actions={
          <button type="button" className="btn btn-primary" onClick={save} disabled={!dirty || pending}>
            {pending ? "Saving…" : "Save changes"}
          </button>
        }
      />
      {message || error ? (
        <div className="mb-20">
          <Callout tone={error ? "error" : "success"} role="status">
            {error ?? message}
          </Callout>
        </div>
      ) : null}
      <Loader state={state} label="Loading settings…">
        {() =>
          draft ? (
            <div className="grid-main">
              <div className="stack">
                {GROUPS.map((g) => (
                  <Card key={g.title}>
                    <h2 className="card-title" style={{ marginBottom: 12 }}>
                      {g.title}
                    </h2>
                    {g.items.map((it) => (
                      <Row key={it.key} label={it.label} help={it.help}>
                        <select
                          className="select"
                          style={{
                            width: 190,
                            flex: "none",
                            background: draft[it.key] !== state.data![it.key] ? "#fff" : undefined,
                            borderColor: draft[it.key] !== state.data![it.key] ? "var(--teal)" : undefined,
                          }}
                          aria-label={it.label}
                          value={String(draft[it.key])}
                          onChange={(e) => {
                            const opt = OPTIONS[it.key].find(([v]) => String(v) === e.target.value)!;
                            setDraft({ ...draft, [it.key]: opt[0] } as PolicySettings);
                            setMessage(null);
                          }}
                        >
                          {OPTIONS[it.key].map(([v, l]) => (
                            <option key={String(v)} value={String(v)}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </Row>
                    ))}
                  </Card>
                ))}
              </div>
              <div className="stack">
                <Card>
                  <div className="row-between" style={{ marginBottom: 6 }}>
                    <h2 className="card-title">KPI definitions</h2>
                    <span className="tag">Fixed</span>
                  </div>
                  {KPI_DEFS.map(([t, d]) => (
                    <div key={t} style={{ padding: "12px 0", borderTop: "1px solid var(--line-soft)" }}>
                      <p style={{ margin: 0, fontWeight: 600, fontSize: 13.5 }}>{t}</p>
                      <p className="muted" style={{ margin: "2px 0 0", fontSize: 13.5 }}>
                        {d}
                      </p>
                    </div>
                  ))}
                  <p className="muted" style={{ fontSize: 12.5, margin: "8px 0 0", paddingTop: 12, borderTop: "1px solid var(--line-soft)" }}>
                    Defined once in SQL views. Changing a definition needs a release, not a setting.
                  </p>
                </Card>
                <Card>
                  <h2 className="card-title" style={{ marginBottom: 8 }}>
                    Recent changes
                  </h2>
                  {(changes.data ?? []).map((c, i) => (
                    <div key={i} style={{ padding: "12px 0", borderTop: "1px solid var(--line-soft)" }}>
                      <p style={{ margin: 0, fontSize: 13.5 }}>
                        {c.label}: {c.from} → {c.to}
                      </p>
                      <p className="mono muted" style={{ margin: "2px 0 0", fontSize: 11.5 }}>
                        {fmtDateTime(c.at)} · {c.by}
                      </p>
                    </div>
                  ))}
                  {changes.data && changes.data.length === 0 ? <p className="muted">No changes recorded yet.</p> : null}
                  <p style={{ margin: "12px 0 0" }}>
                    <Link href="/admin/audit">
                      Open the audit log <IconArrowRight size={14} />
                    </Link>
                  </p>
                </Card>
              </div>
            </div>
          ) : null
        }
      </Loader>
    </>
  );
}

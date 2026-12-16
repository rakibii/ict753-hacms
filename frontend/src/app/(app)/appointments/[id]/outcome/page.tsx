"use client";

/* Screen 11 · Attendance and outcomes. POST /appointments/{id}/outcome. Scenario 3. */
import { useParams } from "next/navigation";
import { useState } from "react";
import { ButtonLink, Callout, Card, CardTitle, Dark, Field, Loader, PageHeader, Timeline } from "@/components/ui";
import { ApiError, api } from "@/lib/api/client";
import { STATUS_LABEL, fmtDateTime, fmtDayLong, fmtRange } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import { now } from "@/lib/time";
import type { AppointmentStatus, AppointmentView, HistoryItem } from "@/lib/types";

const OPTIONS: { value: AppointmentStatus; title: string; desc: string }[] = [
  { value: "attended", title: "Attended", desc: "Seen by the provider. Before the start time this needs an override and a reason" },
  { value: "no_show", title: "No-show", desc: "Did not arrive and did not cancel" },
  { value: "late_cancelled", title: "Late cancelled", desc: "Cancelled inside the notice period" },
  { value: "cancelled", title: "Cancelled", desc: "Cancelled with enough notice to refill the slot" },
];

function OutcomeForm({ a, onSaved }: { a: AppointmentView; onSaved: (history: HistoryItem[], appt: AppointmentView) => void }) {
  const user = useUser();
  const provider = user.role === "provider";
  const beforeStart = now().getTime() < new Date(a.startAt).getTime();
  const initial: AppointmentStatus | null = provider ? "attended" : a.status === "arrived" ? "attended" : null;
  const [choice, setChoice] = useState<AppointmentStatus | null>(initial);
  const [note, setNote] = useState("");
  const [override, setOverride] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const submit = async () => {
    const next: Record<string, string> = {};
    if (!choice) next.outcome = "Choose an outcome.";
    if (choice === "attended" && beforeStart && !override) next.override = "Attended cannot be recorded before the start time without an override.";
    if (choice === "attended" && beforeStart && override && !note.trim()) next.note = "Give a reason for the override.";
    setErrors(next);
    if (Object.keys(next).length || !choice) return;
    setPending(true);
    try {
      const res = await api.post<{ appointment: AppointmentView; history: HistoryItem[] }>(`/appointments/${a.id}/outcome`, { outcome: choice, note: note.trim(), override });
      setSaved(`${STATUS_LABEL[choice]} recorded for ${a.patientCode}. The dashboard and the status history now show it.`);
      onSaved(res.history, res.appointment);
      setNote("");
      setOverride(false);
    } catch (e) {
      if (e instanceof ApiError && e.status !== 403) setErrors({ [e.field ?? "outcome"]: e.detail });
    } finally {
      setPending(false);
    }
  };

  return (
    <Card>
      <CardTitle sub="Cancellations and no-shows are stored as different outcomes and never merged — the no-show rate depends on telling them apart.">Record the outcome</CardTitle>
      {saved ? (
        <div style={{ marginBottom: 16 }}>
          <Callout tone="success" role="status">
            {saved}
          </Callout>
        </div>
      ) : null}
      <fieldset style={{ border: 0, padding: 0, margin: "0 0 18px" }}>
        <legend className="sr-only">Outcome</legend>
        <div className="options">
          {OPTIONS.map((o) => {
            const disabled = (provider && o.value !== "attended") || (o.value === "no_show" && beforeStart);
            return (
              <label key={o.value} className={`option${choice === o.value ? " selected" : ""}`} style={disabled ? { opacity: 0.55, cursor: "not-allowed" } : undefined}>
                <input type="radio" name="outcome" value={o.value} checked={choice === o.value} disabled={disabled} onChange={() => setChoice(o.value)} />
                <span>
                  <p className="option-title">
                    {o.title}
                    {a.status === o.value ? (
                      <span className="muted" style={{ fontWeight: 400 }}>
                        {" "}
                        · current
                      </span>
                    ) : null}
                  </p>
                  <p className="option-desc">{disabled && provider ? "Reception records this outcome" : o.desc}</p>
                </span>
              </label>
            );
          })}
        </div>
        {errors.outcome ? (
          <p className="field-error" role="alert" style={{ marginTop: 10 }}>
            {errors.outcome}
          </p>
        ) : null}
      </fieldset>
      {choice === "attended" && beforeStart ? (
        <div style={{ marginBottom: 18 }}>
          <label className="check">
            <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />
            <span>Record attended before the {fmtRange(a.startAt, a.endAt).split(" ")[0]} start (override)</span>
          </label>
          {errors.override ? (
            <p className="field-error" role="alert" style={{ marginTop: 8 }}>
              {errors.override}
            </p>
          ) : null}
        </div>
      ) : null}
      <Field label={choice === "attended" && beforeStart && override ? "Reason for the override" : "Note (optional)"} htmlFor="note" error={errors.note}>
        <input
          id="note"
          className={`input${errors.note ? " invalid" : ""}`}
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          placeholder={choice === "no_show" ? "No contact on the day" : ""}
        />
      </Field>
      <button type="button" className="btn btn-primary btn-block" onClick={submit} disabled={pending}>
        {pending ? "Saving…" : "Save outcome"}
      </button>
    </Card>
  );
}

export default function OutcomePage() {
  const { id } = useParams<{ id: string }>();
  const user = useUser();
  const appt = useApi<AppointmentView>(`/appointments/${id}`);
  const history = useApi<HistoryItem[]>(`/appointments/${id}/history`);
  const a = appt.data;
  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title={a ? `Appointment ${a.patientCode}` : "Record the outcome"}
        sub={a ? `${a.serviceName} · ${a.providerCode} · ${fmtDayLong(a.startAt, true)}, ${fmtRange(a.startAt, a.endAt)}` : undefined}
        actions={
          <ButtonLink href={user.role === "provider" ? "/my-sessions" : "/attendance"} variant="white">
            {user.role === "provider" ? "Back to my sessions" : "Back to attendance"}
          </ButtonLink>
        }
      />
      <Loader state={appt} label="Loading the appointment…">
        {(ap) => (
          <div className="grid-main">
            <OutcomeForm
              a={ap}
              onSaved={(h, updated) => {
                history.setData(h);
                appt.setData(updated);
              }}
            />
            <div className="stack">
              <Card>
                <CardTitle sub="Append-only. A previous status is never overwritten.">Status history</CardTitle>
                {history.data ? <Timeline items={history.data} fmt={fmtDateTime} /> : <p className="muted">Loading…</p>}
              </Card>
              <Dark eyebrow="Scenario 3">
                <p>A scheduled appointment becomes a no-show. The dashboard and the status history update consistently, from the same record.</p>
              </Dark>
            </div>
          </div>
        )}
      </Loader>
    </>
  );
}

"use client";

/* Screen 09 · Cancel appointment. POST /appointments/{id}/cancel. */
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ButtonLink, Card, CardTitle, Dark, Field, Loader, PageHeader } from "@/components/ui";
import { ApiError, api } from "@/lib/api/client";
import { CHANNEL_LABEL, STATUS_LABEL, fmtDayLong, fmtDayShort, fmtDuration, fmtRange, fmtTime } from "@/lib/format";
import { setFlash } from "@/lib/flash";
import { useApi, useTicker } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import { HOUR, now } from "@/lib/time";
import type { AppointmentView, PolicySettings } from "@/lib/types";

const REASONS = ["Patient request", "Unwell", "Transport problem", "Work commitment", "Clinic request", "Other"];

function CancelForm({ a, settings }: { a: AppointmentView; settings: PolicySettings }) {
  const router = useRouter();
  useTicker(30_000);
  const [reason, setReason] = useState(REASONS[0]);
  const [note, setNote] = useState("");
  const [followUp, setFollowUp] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const notice = new Date(a.startAt).getTime() - now().getTime();
  const late = notice < settings.lateCancelHours * HOUR;
  const outcome = late ? "late_cancelled" : "cancelled";
  const queued = a.reminder?.status === "queued";

  const submit = async () => {
    setPending(true);
    setError(null);
    try {
      const res = await api.post<AppointmentView>(`/appointments/${a.id}/cancel`, { reason, note, addFollowUp: late || followUp });
      setFlash(`${res.patientCode} cancelled — recorded as ${STATUS_LABEL[res.status]}.`);
      router.push(`/appointments/${a.id}`);
    } catch (e) {
      setPending(false);
      if (e instanceof ApiError && e.status !== 403) setError(e.detail);
    }
  };

  return (
    <div className="grid-main">
      <Card>
        <div className="grid-even" style={{ gap: 14, marginBottom: 24 }}>
          <div className="callout callout-field" style={{ display: "block" }}>
            <p className="eyebrow" style={{ color: "var(--muted)", margin: "0 0 6px" }}>
              Notice given
            </p>
            <p style={{ fontFamily: "var(--font-head)", fontSize: 24, fontWeight: 600, color: "var(--ink)", letterSpacing: "-0.02em" }}>{fmtDuration(notice)}</p>
          </div>
          <div className={`callout ${late ? "callout-warn" : "callout-success"}`} style={{ display: "block" }}>
            <p className="eyebrow" style={{ color: late ? "var(--amber)" : "var(--teal)", margin: "0 0 6px" }}>
              Will be recorded as
            </p>
            <p style={{ fontFamily: "var(--font-head)", fontSize: 24, fontWeight: 600, letterSpacing: "-0.02em", color: late ? "var(--amber)" : "var(--teal)" }}>
              {STATUS_LABEL[outcome]}
            </p>
          </div>
        </div>
        {error ? (
          <p className="callout callout-error" role="alert" style={{ marginBottom: 18 }}>
            {error}
          </p>
        ) : null}
        <Field label="Reason" htmlFor="reason">
          <select id="reason" className="select" value={reason} onChange={(e) => setReason(e.target.value)}>
            {REASONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </Field>
        <Field label="Note (optional)" htmlFor="note">
          <input id="note" className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Patient travelling that week" />
        </Field>
        <label className="check">
          <input type="checkbox" checked={late || followUp} disabled={late} onChange={(e) => setFollowUp(e.target.checked)} />
          <span>
            Add to the follow-up list to rebook
            {late ? <span className="table-sub">Late cancellations always go on the follow-up list.</span> : null}
          </span>
        </label>
        <div className="actions">
          <button type="button" className="btn btn-danger btn-grow" onClick={submit} disabled={pending}>
            {pending ? "Cancelling…" : "Cancel appointment"}
          </button>
          <ButtonLink href={`/appointments/${a.id}`} variant="secondary">
            Keep appointment
          </ButtonLink>
        </div>
      </Card>
      <div className="stack">
        <Card>
          <CardTitle>What happens</CardTitle>
          {[
            `Status becomes ${STATUS_LABEL[outcome]}, with a timestamp. The history is appended, never overwritten.`,
            `The ${fmtTime(a.startAt)} slot returns to the free list straight away.`,
            queued ? `The queued ${CHANNEL_LABEL[a.reminder!.channel]} reminder for ${fmtDayShort(a.reminder!.sendAt)} is withdrawn.` : "No queued reminder needs withdrawing.",
            "The audit log records who cancelled, when and why.",
          ].map((text, i) => (
            <div className="notice-row" key={i} style={i === 0 ? { borderTop: "1px solid var(--line-soft)" } : undefined}>
              <span className="step-num">{i + 1}</span>
              <span>{text}</span>
            </div>
          ))}
        </Card>
        <Dark eyebrow={`Inside ${settings.lateCancelHours} hours`} tone="amber">
          <p>The same action records Late cancelled instead. It is counted separately from no-shows, so the no-show rate is not inflated. The notice period is a policy setting.</p>
        </Dark>
      </div>
    </div>
  );
}

export default function CancelPage() {
  const { id } = useParams<{ id: string }>();
  const user = useUser();
  const state = useApi<AppointmentView>(`/appointments/${id}`);
  const settings = useApi<PolicySettings>("/settings");
  const a = state.data;
  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title={a ? `Cancel ${a.patientCode}` : "Cancel appointment"}
        sub={a ? `${a.serviceName} · ${a.providerCode} · ${fmtDayLong(a.startAt, true)}, ${fmtRange(a.startAt, a.endAt)}` : undefined}
      />
      <Loader state={state} label="Loading the appointment…">
        {(appt) =>
          (appt.status === "booked" || appt.status === "arrived") && new Date(appt.startAt).getTime() > now().getTime() ? (
            settings.data ? (
              <CancelForm a={appt} settings={settings.data} />
            ) : null
          ) : (
            <Card>
              <p style={{ margin: 0 }}>
                This appointment is {STATUS_LABEL[appt.status].toLowerCase()}
                {new Date(appt.startAt).getTime() <= now().getTime() ? " and has started" : ""}, so it cannot be cancelled here. Record the outcome instead.
              </p>
              <div className="actions">
                <ButtonLink href={`/appointments/${appt.id}/outcome`}>Record outcome</ButtonLink>
                <ButtonLink href={`/appointments/${appt.id}`} variant="secondary">
                  Back to the appointment
                </ButtonLink>
              </div>
            </Card>
          )
        }
      </Loader>
    </>
  );
}

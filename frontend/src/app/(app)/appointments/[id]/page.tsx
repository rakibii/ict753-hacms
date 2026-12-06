"use client";

/* Screen 07 · Appointment details. GET /appointments/{id}; GET /appointments/{id}/history. */
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ButtonLink, Card, CardTitle, KV, Loader, PageHeader, StatusPill, Timeline } from "@/components/ui";
import { api } from "@/lib/api/client";
import { CHANNEL_LABEL, REMINDER_LABEL, fmtDateTime, fmtDateTimeYear, fmtDayLong, fmtDayShort, fmtLeadTime, fmtRange, fmtTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import { dayKey, now } from "@/lib/time";
import type { AppointmentView, HistoryItem } from "@/lib/types";

function reminderText(a: AppointmentView): string {
  const r = a.reminder;
  if (!r) return "None requested";
  const ch = CHANNEL_LABEL[r.channel];
  if (r.status === "queued") return `${ch} queued for ${fmtDayShort(r.sendAt)}, ${fmtTime(r.sendAt)}`;
  if (r.status === "sent") return `${ch} sent ${fmtDayShort(r.sendAt)}, ${fmtTime(r.sendAt)}`;
  if (r.status === "skipped") return `${ch} skipped — booked under 48 hours ahead`;
  return `${ch} ${REMINDER_LABEL[r.status].toLowerCase()}`;
}

export default function AppointmentPage() {
  const { id } = useParams<{ id: string }>();
  const user = useUser();
  const appt = useApi<AppointmentView>(`/appointments/${id}`, { live: true });
  const history = useApi<HistoryItem[]>(`/appointments/${id}/history`, { live: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkIn = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/appointments/${id}/check-in`);
      appt.reload();
      history.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check-in failed.");
    } finally {
      setBusy(false);
    }
  };

  const a = appt.data;
  const desk = user.role !== "provider";
  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title={a ? `Appointment ${a.patientCode}` : "Appointment"}
        sub={a ? `${a.serviceName} · ${a.providerCode} · ${fmtDayLong(a.startAt, true)}, ${fmtRange(a.startAt, a.endAt)}` : undefined}
        actions={
          desk ? (
            <ButtonLink href="/patients" variant="white">
              Back to patients
            </ButtonLink>
          ) : (
            <ButtonLink href="/my-sessions" variant="white">
              Back to my sessions
            </ButtonLink>
          )
        }
      />
      <Loader state={appt} label="Loading the appointment…">
        {(a) => {
          const started = new Date(a.startAt).getTime() <= now().getTime();
          const today = dayKey(new Date(a.startAt)) === dayKey(now());
          const open = a.status === "booked" || a.status === "arrived";
          return (
            <div className="grid-main">
              <Card>
                <div className="row-between" style={{ marginBottom: 12 }}>
                  <StatusPill status={a.status} arrivedAt={a.arrivedAt} />
                  <span className="mono muted" style={{ fontSize: 12.5 }}>
                    #{a.id}
                  </span>
                </div>
                <KV
                  rows={[
                    [
                      "Patient",
                      <span key="p" className="mono" style={{ color: "var(--teal)", fontWeight: 500 }}>
                        {a.patientCode}
                      </span>,
                    ],
                    ["Service", `${a.serviceName} — ${a.durationMinutes} min`],
                    ["Provider", `${a.providerCode} — ${a.providerDiscipline}`],
                    ["Clinic", a.clinicName],
                    ["Booked", `${fmtDateTimeYear(a.bookedAt)} · ${a.bookedByName}`],
                    ["Lead time", fmtLeadTime(a.bookedAt, a.startAt)],
                    ["Reminder", reminderText(a)],
                    ...(a.cancelReason ? ([["Reason", a.cancelReason]] as [string, string][]) : []),
                  ]}
                />
                {error ? (
                  <p className="field-error" role="alert" style={{ marginTop: 14 }}>
                    {error}
                  </p>
                ) : null}
                {desk ? (
                  <div className="actions">
                    {a.status === "booked" && !started ? (
                      <ButtonLink href={`/appointments/${a.id}/reschedule`}>Reschedule</ButtonLink>
                    ) : (
                      <button type="button" className="btn btn-primary" disabled>
                        Reschedule
                      </button>
                    )}
                    {open && !started ? (
                      <ButtonLink href={`/appointments/${a.id}/cancel`} variant="danger-outline">
                        Cancel appointment
                      </ButtonLink>
                    ) : (
                      <button type="button" className="btn btn-danger-outline" disabled style={{ opacity: 0.5 }}>
                        Cancel appointment
                      </button>
                    )}
                    {started || !open ? (
                      <ButtonLink href={`/appointments/${a.id}/outcome`} variant="tint">
                        {open ? "Record outcome" : "Outcome and history"}
                      </ButtonLink>
                    ) : (
                      <button type="button" className="btn btn-tint" disabled={!today || a.status !== "booked" || busy} onClick={checkIn}>
                        {a.status === "arrived" ? `Checked in ${fmtTime(a.arrivedAt!)}` : busy ? "Checking in…" : "Check in"}
                      </button>
                    )}
                  </div>
                ) : a.status === "arrived" && started ? (
                  <div className="actions">
                    <ButtonLink href={`/appointments/${a.id}/outcome`}>Mark attended</ButtonLink>
                  </div>
                ) : null}
                <p className="muted" style={{ fontSize: 12.5, margin: "16px 0 0" }}>
                  Check-in opens on the day of the appointment. On the day, a patient who does not arrive is recorded as a no-show from the daily queue.
                </p>
              </Card>
              <div className="stack">
                <Card>
                  <CardTitle sub="Append-only. A previous status is never overwritten.">Status history</CardTitle>
                  {history.data ? <Timeline items={history.data} fmt={fmtDateTime} /> : <p className="muted">Loading…</p>}
                </Card>
                {desk ? (
                  <Card>
                    <CardTitle>Before the day</CardTitle>
                    <div className="notice-row" style={{ borderTop: "1px solid var(--line-soft)" }}>
                      <div>
                        <strong style={{ fontWeight: 600 }}>Reschedule</strong>
                        <p className="muted" style={{ margin: "2px 0 0" }}>
                          Back to slot search. The appointment keeps its ID and its history.
                        </p>
                      </div>
                    </div>
                    <div className="notice-row">
                      <div>
                        <strong style={{ fontWeight: 600 }}>Cancel 24 hours or more ahead</strong>
                        <p className="muted" style={{ margin: "2px 0 0" }}>
                          Recorded as Cancelled. The slot reopens straight away.
                        </p>
                      </div>
                    </div>
                    <div className="notice-row">
                      <div>
                        <strong style={{ fontWeight: 600 }}>Cancel inside 24 hours</strong>
                        <p className="muted" style={{ margin: "2px 0 0" }}>
                          Recorded as Late cancelled, counted separately from no-shows.
                        </p>
                      </div>
                    </div>
                    <p className="muted" style={{ fontSize: 12.5, margin: "8px 0 0" }}>
                      <Link href={`/patients`}>Find another patient</Link>
                    </p>
                  </Card>
                ) : null}
              </div>
            </div>
          );
        }}
      </Loader>
    </>
  );
}

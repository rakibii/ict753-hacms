"use client";

/* Screen 12 · Reminder queue. GET /reminders; POST /reminders/requeue. Simulated only. */
import { useState } from "react";
import { IconMail } from "@/components/icons";
import { Callout, Card, EmptyState, Loader, PageHeader, Pill, Stat, TableWrap } from "@/components/ui";
import { api, qs } from "@/lib/api/client";
import { CHANNEL_LABEL, REMINDER_LABEL, REMINDER_TONE, fmtDateLong, fmtDateTime, fmtInt, fmtPct } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { useUser } from "@/lib/session";
import { now } from "@/lib/time";
import type { ClinicView, RemindersView } from "@/lib/types";

export default function RemindersPage() {
  const user = useUser();
  const admin = user.role === "administrator";
  const [stateFilter, setStateFilter] = useState("all");
  const [clinic, setClinic] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clinics = useApi<ClinicView[]>(admin ? "/clinics" : null);
  const state = useApi<RemindersView>(`/reminders${qs({ state: stateFilter === "all" ? null : stateFilter, clinic: clinic || null })}`, { live: true });

  const requeue = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ requeued: number }>("/reminders/requeue", { clinic: clinic || undefined });
      setMessage(
        res.requeued
          ? `${res.requeued} failed reminder${res.requeued === 1 ? "" : "s"} re-queued for the next hour.`
          : "No failed reminder could be re-queued: their appointments are too close or no longer open.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader eyebrow="System" title="Reminder queue" sub={`Simulated · ${fmtDateLong(now())}`} />
      <div className="stack">
        <Callout tone="info">
          Nothing here is delivered. Messages are generated and their state tracked so reminder coverage can be measured, but none reaches a real person.
        </Callout>
        <Loader state={state} label="Loading the reminder queue…">
          {(d) => (
            <>
              <div className="tiles-4">
                <Stat label="Queued" value={fmtInt(d.stats.queued)} />
                <Stat label="Sent (simulated)" value={fmtInt(d.stats.sent)} />
                <Stat label="Failed" value={fmtInt(d.stats.failed)} />
                <Stat label="Coverage" value={fmtPct(d.stats.coverage, 0)} note="eligible appointments reminded, 12 months" />
              </div>
              <Card flush>
                <div className="card-head">
                  <h2 className="card-title">Queue</h2>
                  <div className="row">
                    {admin && clinics.data ? (
                      <select className="select select-sm" aria-label="Clinic" value={clinic} onChange={(e) => setClinic(e.target.value)}>
                        <option value="">All clinics</option>
                        {clinics.data.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.shortName}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    <select className="select select-sm" aria-label="State" value={stateFilter} onChange={(e) => setStateFilter(e.target.value)}>
                      <option value="all">All states</option>
                      {(["queued", "sent", "failed", "withdrawn", "skipped"] as const).map((s) => (
                        <option key={s} value={s}>
                          {REMINDER_LABEL[s]}
                        </option>
                      ))}
                    </select>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={requeue} disabled={busy || d.stats.failed === 0}>
                      Re-queue failed
                    </button>
                  </div>
                </div>
                {message ? (
                  <p className="callout callout-success" role="status" style={{ margin: "0 26px 14px" }}>
                    {message}
                  </p>
                ) : null}
                {d.rows.length === 0 && stateFilter !== "all" ? (
                  <EmptyState icon={<IconMail size={22} />} title={`No ${REMINDER_LABEL[stateFilter as keyof typeof REMINDER_LABEL].toLowerCase()} reminders here`}>
                    None has a send time from three days ago to three days ahead. Choose All states to see the rest of the queue.
                  </EmptyState>
                ) : d.rows.length === 0 ? (
                  <EmptyState icon={<IconMail size={22} />} title="Nothing queued">
                    A reminder is queued when an appointment is booked 48 hours or more ahead.
                  </EmptyState>
                ) : (
                  <TableWrap label="Reminder queue">
                    <table className="table" style={{ minWidth: 640 }}>
                      <thead>
                        <tr>
                          <th scope="col">Appointment</th>
                          <th scope="col">Channel</th>
                          <th scope="col">Send time</th>
                          <th scope="col">Appointment time</th>
                          <th scope="col" className="right">
                            State
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.rows.map((r) => (
                          <tr key={r.id}>
                            <td className="mono">{r.patientCode}</td>
                            <td className="muted">{CHANNEL_LABEL[r.channel]}</td>
                            <td className="mono muted" style={{ fontSize: 12.5 }}>
                              {fmtDateTime(r.sendAt)}
                            </td>
                            <td className="mono muted" style={{ fontSize: 12.5 }}>
                              {fmtDateTime(r.appointmentAt)}
                            </td>
                            <td className="right">
                              <Pill tone={REMINDER_TONE[r.status]}>{REMINDER_LABEL[r.status]}</Pill>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableWrap>
                )}
                <p className="card-foot">Showing send times from three days ago to three days ahead, newest first.</p>
              </Card>
            </>
          )}
        </Loader>
      </div>
    </>
  );
}

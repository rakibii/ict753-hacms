"use client";

/* Screen 21 · Provider: my sessions. GET /me/sessions?date=; POST /appointments/{id}/outcome. */
import Link from "next/link";
import { useState } from "react";
import { IconLock } from "@/components/icons";
import { Card, EmptyState, Loader, PageHeader, Pill, Stat, StatusPill, TableWrap } from "@/components/ui";
import { ApiError, api } from "@/lib/api/client";
import { fmtDayLong, fmtTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import { addDaysKey, dayKey, now } from "@/lib/time";
import type { SessionsView } from "@/lib/types";

export default function MySessionsPage() {
  const user = useUser();
  const [date, setDate] = useState(dayKey(now()));
  const state = useApi<SessionsView>(`/me/sessions?date=${date}`, { live: true });
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const d = state.data;

  const markAttended = async (id: number) => {
    setBusy(id);
    setError(null);
    try {
      await api.post(`/appointments/${id}/outcome`, { outcome: "attended" });
      state.reload();
    } catch (e) {
      if (e instanceof ApiError && e.status !== 403) setError(e.detail);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title="My sessions"
        sub={d ? `${fmtDayLong(d.date, true)} · ${d.hours ? `${d.hours.start} – ${d.hours.end}` : "not rostered"}` : "Loading…"}
        actions={
          <>
            <button type="button" className="btn btn-white btn-sm" onClick={() => setDate(addDaysKey(date, -1))}>
              Previous day
            </button>
            <button type="button" className="btn btn-white btn-sm" onClick={() => setDate(dayKey(now()))}>
              Today
            </button>
            <button type="button" className="btn btn-white btn-sm" onClick={() => setDate(addDaysKey(date, 1))}>
              Next day
            </button>
          </>
        }
      />
      <div className="stack">
        <div className="callout callout-neutral">
          <IconLock size={17} />
          <p>You see your own sessions and each appointment&apos;s status. Patient detail beyond the reference is not shown, because your role does not need it.</p>
        </div>
        <Loader state={state} label="Loading your sessions…">
          {(s) => (
            <>
              <div className="tiles-3">
                <Stat label={s.date === dayKey(now()) ? "Booked today" : "Booked"} value={s.stats.booked} />
                <Stat label="Seen so far" value={s.stats.seen} />
                <Stat label="Free slots left" value={s.stats.freeSlots} />
              </div>
              <Card flush>
                <div className="card-head">
                  <h2 className="card-title">{s.date === dayKey(now()) ? "Today" : fmtDayLong(s.date)}</h2>
                  <span className="muted" style={{ fontSize: 12.5 }}>
                    Reception checks patients in. You mark them attended after the consultation.
                  </span>
                </div>
                {error ? (
                  <p className="field-error" role="alert" style={{ padding: "0 26px 12px" }}>
                    {error}
                  </p>
                ) : null}
                {!s.hours ? (
                  <EmptyState title="Not rostered on this day">Your sessions appear here on rostered days.</EmptyState>
                ) : (
                  <TableWrap label="My sessions">
                    <table className="table">
                      <tbody>
                        {s.rows.map((r) =>
                          r.kind === "free" ? (
                            <tr key={`free-${r.startAt}`}>
                              <td className="mono" style={{ width: 80 }}>
                                {fmtTime(r.startAt)}
                              </td>
                              <td className="mono muted" style={{ width: 110 }}>
                                —
                              </td>
                              <td className="muted">Unbooked until {fmtTime(r.endAt)}</td>
                              <td className="right">
                                <Pill tone="grey">Free</Pill>
                              </td>
                              <td style={{ width: 150 }} />
                            </tr>
                          ) : (
                            <tr key={r.appointment.id}>
                              <td className="mono" style={{ width: 80 }}>
                                {fmtTime(r.appointment.startAt)}
                              </td>
                              <td className="mono muted" style={{ width: 110 }}>
                                <Link href={`/appointments/${r.appointment.id}`} style={{ color: "inherit" }}>
                                  {r.appointment.patientCode}
                                </Link>
                              </td>
                              <td className="muted">{r.appointment.serviceName}</td>
                              <td className="right">
                                {r.appointment.status === "arrived" ? (
                                  <Pill tone="solid">Arrived {r.appointment.arrivedAt ? fmtTime(r.appointment.arrivedAt) : ""}</Pill>
                                ) : (
                                  <StatusPill status={r.appointment.status} />
                                )}
                              </td>
                              <td className="right" style={{ width: 150 }}>
                                {r.canMarkAttended ? (
                                  <button type="button" className="btn btn-primary btn-xs" onClick={() => markAttended(r.appointment.id)} disabled={busy === r.appointment.id}>
                                    {busy === r.appointment.id ? "Saving…" : "Mark attended"}
                                  </button>
                                ) : null}
                              </td>
                            </tr>
                          ),
                        )}
                      </tbody>
                    </table>
                  </TableWrap>
                )}
              </Card>
            </>
          )}
        </Loader>
      </div>
    </>
  );
}

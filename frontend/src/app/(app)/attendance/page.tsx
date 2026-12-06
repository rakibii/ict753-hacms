"use client";

/*
 * Attendance: the list behind the Attendance menu item. Appointments that have
 * started and still need an outcome, and what was recorded today. Each row
 * opens screen 11 (Attendance and outcomes).
 */
import Link from "next/link";
import { IconCheckCircle } from "@/components/icons";
import { Card, CardHead, EmptyState, Loader, PageHeader, StatusPill } from "@/components/ui";
import { fmtDayShort, fmtTime, fmtWhen } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import { dayKey, now } from "@/lib/time";
import type { AttendanceView } from "@/lib/types";

export default function AttendancePage() {
  const user = useUser();
  const state = useApi<AttendanceView>("/attendance", { live: true });
  return (
    <>
      <PageHeader eyebrow={eyebrowFor(user)} title="Attendance and outcomes" sub="Cancellations and no-shows are stored as different outcomes and never merged." />
      <Loader state={state} label="Loading appointments that need an outcome…">
        {(d) => (
          <div className="stack">
            <Card flush>
              <CardHead title="Needs an outcome" sub="Started, with no outcome recorded yet. Nothing is marked automatically." />
              {d.needsOutcome.length === 0 ? (
                <EmptyState icon={<IconCheckCircle size={22} />} title="All caught up">
                  Every appointment that has started has an outcome.
                </EmptyState>
              ) : (
                <div className="table-wrap">
                  <table className="table" style={{ minWidth: 700 }}>
                    <thead>
                      <tr>
                        <th scope="col">When</th>
                        <th scope="col">Patient</th>
                        <th scope="col">Service</th>
                        <th scope="col">Provider</th>
                        <th scope="col">Status</th>
                        <th scope="col" className="right">
                          Action
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.needsOutcome.map((a) => (
                        <tr key={a.id}>
                          <td className="mono">{dayKey(new Date(a.startAt)) === dayKey(now()) ? fmtTime(a.startAt) : `${fmtDayShort(a.startAt)} ${fmtTime(a.startAt)}`}</td>
                          <td className="mono" style={{ fontWeight: 600 }}>
                            {a.patientCode}
                          </td>
                          <td>{a.serviceName}</td>
                          <td className="muted">{a.providerCode}</td>
                          <td>
                            <StatusPill status={a.status} arrivedAt={a.arrivedAt} />
                          </td>
                          <td className="right">
                            <Link href={`/appointments/${a.id}/outcome`} style={{ fontWeight: 600 }}>
                              Record outcome
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            <Card flush>
              <CardHead title="Recorded today" />
              {d.recorded.length === 0 ? (
                <EmptyState title="No outcomes recorded yet today" />
              ) : (
                <div className="table-wrap">
                  <table className="table compact" style={{ minWidth: 640 }}>
                    <thead>
                      <tr>
                        <th scope="col">Appointment</th>
                        <th scope="col">Patient</th>
                        <th scope="col">Service</th>
                        <th scope="col">Outcome</th>
                        <th scope="col" className="right">
                          History
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.recorded.map((a) => (
                        <tr key={a.id}>
                          <td className="mono">{fmtWhen(a.startAt)}</td>
                          <td className="mono">{a.patientCode}</td>
                          <td>{a.serviceName}</td>
                          <td>
                            <StatusPill status={a.status} />
                          </td>
                          <td className="right">
                            <Link href={`/appointments/${a.id}/outcome`}>View</Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        )}
      </Loader>
    </>
  );
}

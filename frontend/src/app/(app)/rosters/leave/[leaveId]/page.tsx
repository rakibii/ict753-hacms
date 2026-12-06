"use client";

/* Screen 15 · Resolve leave conflicts. GET /leave/{id}/conflicts; POST /leave/{id}/apply. Scenario 2. */
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { IconInfo } from "@/components/icons";
import { ButtonLink, Callout, Card, Dark, Loader, PageHeader, Pill } from "@/components/ui";
import { ApiError, api } from "@/lib/api/client";
import { fmtDayLong, fmtTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import { dayKey } from "@/lib/time";
import type { LeaveConflicts, LeaveDecision } from "@/lib/types";

function leaveLabel(c: LeaveConflicts): string {
  const s = c.leave.startAt;
  const e = c.leave.endAt;
  return dayKey(new Date(s)) === dayKey(new Date(e))
    ? `${fmtDayLong(s, true)}, ${fmtTime(s)} – ${fmtTime(e)}`
    : `${fmtDayLong(s, true)} ${fmtTime(s)} – ${fmtDayLong(e, true)} ${fmtTime(e)}`;
}

export default function LeaveConflictsPage() {
  const { leaveId } = useParams<{ leaveId: string }>();
  const user = useUser();
  const state = useApi<LeaveConflicts>(`/leave/${leaveId}/conflicts`);
  const [decisions, setDecisions] = useState<Record<number, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState<number | null>(null);

  const d = state.data;
  const decided = useMemo(() => (d ? d.conflicts.filter((c) => decisions[c.appointment.id]).length : 0), [d, decisions]);

  const apply = async () => {
    if (!d) return;
    setPending(true);
    setError(null);
    const body: Record<number, LeaveDecision> = {};
    for (const c of d.conflicts) {
      const v = decisions[c.appointment.id];
      body[c.appointment.id] = v === "reschedule" ? { type: "reschedule" } : { type: "reassign", providerId: Number(v) };
    }
    try {
      const res = await api.post<{ applied: number }>(`/leave/${leaveId}/apply`, { decisions: body });
      setApplied(res.applied);
      state.reload();
    } catch (e) {
      if (e instanceof ApiError && e.status !== 403) {
        setError(e.detail);
        state.reload();
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title="Resolve leave conflicts"
        sub={d ? `${d.provider.code} · leave ${leaveLabel(d)}` : "Loading…"}
        actions={
          <ButtonLink href={d ? `/rosters/${d.provider.id}` : "/rosters"} variant="white">
            Back to roster
          </ButtonLink>
        }
      />
      <Loader state={state} label="Loading the conflicts…">
        {(c) => (
          <div className="stack">
            {c.leave.status === "applied" ? (
              <Callout tone="success" title="The leave is applied">
                {applied != null
                  ? `${applied} appointment${applied === 1 ? " was" : "s were"} reassigned or moved to the follow-up list. Every change is in the status history and the audit log.`
                  : "Every booked appointment inside it had a decision."}
              </Callout>
            ) : (
              <div className="callout callout-warn">
                <IconInfo size={17} />
                <p>
                  <strong>The leave is saved as pending.</strong> It takes effect once every booked appointment inside it has a decision. Nothing is deleted.
                </p>
              </div>
            )}
            {error ? (
              <Callout tone="error" role="alert">
                {error}
              </Callout>
            ) : null}
            {c.leave.status === "pending" ? (
              <Card flush>
                <div className="card-head">
                  <h2 className="card-title">
                    {c.conflicts.length} booked appointment{c.conflicts.length === 1 ? "" : "s"} inside the leave
                  </h2>
                </div>
                <div className="table-wrap">
                  <table className="table" style={{ minWidth: 760 }}>
                    <thead>
                      <tr>
                        <th scope="col">Time</th>
                        <th scope="col">Patient</th>
                        <th scope="col">Service</th>
                        <th scope="col">Decision</th>
                        <th scope="col" className="right">
                          State
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {c.conflicts.map(({ appointment: a, options }) => (
                        <tr key={a.id}>
                          <td className="mono">{fmtTime(a.startAt)}</td>
                          <td className="mono muted">{a.patientCode}</td>
                          <td>{a.serviceName}</td>
                          <td>
                            <label className="sr-only" htmlFor={`d-${a.id}`}>
                              Decision for {a.patientCode}
                            </label>
                            <select
                              id={`d-${a.id}`}
                              className="select select-sm"
                              style={{ width: "100%", maxWidth: 300 }}
                              value={decisions[a.id] ?? ""}
                              onChange={(e) => setDecisions((x) => ({ ...x, [a.id]: e.target.value }))}
                            >
                              <option value="">Choose a decision</option>
                              {options.map((o) => (
                                <option key={o.providerId} value={o.providerId}>
                                  Reassign to {o.providerCode} (free)
                                </option>
                              ))}
                              <option value="reschedule">Reschedule, add to follow-up list</option>
                            </select>
                          </td>
                          <td className="right">{decisions[a.id] ? <Pill tone="teal">Ready</Pill> : <Pill tone="amber">Needs a decision</Pill>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="card-foot">Only providers who offer the service and are free for the whole appointment are offered.</p>
                <div className="row-between" style={{ padding: "18px 26px", background: "#F8F6F2", borderTop: "1px solid var(--line-soft)" }}>
                  <span>
                    <strong>
                      {decided} of {c.conflicts.length} decided.
                    </strong>{" "}
                    <span className="muted">
                      {decided < c.conflicts.length
                        ? `${c.conflicts
                            .filter((x) => !decisions[x.appointment.id])
                            .map((x) => x.appointment.patientCode)
                            .slice(0, 3)
                            .join(", ")} still need${c.conflicts.length - decided === 1 ? "s" : ""} a decision.`
                        : "Ready to apply."}
                    </span>
                  </span>
                  <button type="button" className="btn btn-primary" disabled={decided < c.conflicts.length || pending} onClick={apply}>
                    {pending ? "Applying…" : "Apply leave and changes"}
                  </button>
                </div>
              </Card>
            ) : null}
            <div className="grid-even">
              <Dark eyebrow="Scenario 2" tone="amber">
                <p>A provider changes availability. Conflicting future appointments are flagged for reassignment rather than silently deleted.</p>
              </Dark>
              <Card>
                <h2 className="card-title" style={{ marginBottom: 10 }}>
                  What is written
                </h2>
                <p className="muted" style={{ margin: 0, lineHeight: 1.6 }}>
                  Each reassignment adds a status-history event and an audit entry naming both providers. Patients marked for rescheduling appear on the reception follow-up list.
                </p>
              </Card>
            </div>
          </div>
        )}
      </Loader>
    </>
  );
}

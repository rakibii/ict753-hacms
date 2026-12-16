"use client";

/*
 * Screen 14 · Provider availability. GET, PUT /providers/{id}/roster;
 * POST /providers/{id}/leave. Scenario 2: leave over booked appointments
 * raises a warning instead of deleting anything.
 */
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { IconWarning } from "@/components/icons";
import { Card, CardTitle, Dark, Field, Loader, PageHeader, Pill } from "@/components/ui";
import { ApiError, api } from "@/lib/api/client";
import { fmtDateLong, fmtDateTime, fmtDayShort, fmtTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import { addDays, addDaysKey, dayKey, now, pad2, weekdayOfKey } from "@/lib/time";
import type { LeaveResult, RosterDay, RosterView } from "@/lib/types";

const WEEKDAY = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function localInput(d: Date): string {
  return `${dayKey(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function PatternEditor({ view, onSaved, onCancel }: { view: RosterView; onSaved: () => void; onCancel: () => void }) {
  const [days, setDays] = useState(view.days.map((d) => ({ ...d, breakStart: d.breakStart ?? "", breakEnd: d.breakEnd ?? "" })));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const set = (i: number, patch: Partial<(typeof days)[number]>) => setDays((all) => all.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  const save = async () => {
    setPending(true);
    setError(null);
    const body: RosterDay[] = days
      .filter((d) => d.working)
      .map((d) => ({ weekday: d.weekday, start: d.start, end: d.end, ...(d.breakStart && d.breakEnd ? { breakStart: d.breakStart, breakEnd: d.breakEnd } : {}) }));
    try {
      await api.put(`/providers/${view.provider.id}/roster`, { days: body });
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.status !== 403) setError(e.detail);
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      {error ? (
        <p className="callout callout-warn" role="alert" style={{ margin: "0 26px 14px" }}>
          {error}
        </p>
      ) : null}
      <div className="table-wrap">
        <table className="table compact">
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Works</th>
              <th scope="col">Hours</th>
              <th scope="col">Break</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d, i) => (
              <tr key={d.weekday}>
                <td>{WEEKDAY[d.weekday]}</td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Works on ${WEEKDAY[d.weekday]}`}
                    checked={d.working}
                    onChange={(e) => set(i, { working: e.target.checked, start: d.start || "09:00", end: d.end || "17:00" })}
                    style={{ accentColor: "var(--teal)", width: 17, height: 17 }}
                  />
                </td>
                <td>
                  <span className="row" style={{ flexWrap: "nowrap" }}>
                    <input
                      className="input input-sm mono"
                      type="time"
                      aria-label={`${WEEKDAY[d.weekday]} start`}
                      value={d.start}
                      disabled={!d.working}
                      onChange={(e) => set(i, { start: e.target.value })}
                    />
                    <input
                      className="input input-sm mono"
                      type="time"
                      aria-label={`${WEEKDAY[d.weekday]} end`}
                      value={d.end}
                      disabled={!d.working}
                      onChange={(e) => set(i, { end: e.target.value })}
                    />
                  </span>
                </td>
                <td>
                  <span className="row" style={{ flexWrap: "nowrap" }}>
                    <input
                      className="input input-sm mono"
                      type="time"
                      aria-label={`${WEEKDAY[d.weekday]} break start`}
                      value={d.breakStart}
                      disabled={!d.working}
                      onChange={(e) => set(i, { breakStart: e.target.value })}
                    />
                    <input
                      className="input input-sm mono"
                      type="time"
                      aria-label={`${WEEKDAY[d.weekday]} break end`}
                      value={d.breakEnd}
                      disabled={!d.working}
                      onChange={(e) => set(i, { breakEnd: e.target.value })}
                    />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ padding: "16px 26px 22px" }}>
        <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={pending}>
          {pending ? "Saving…" : "Save pattern"}
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>
          Cancel
        </button>
        <span className="muted" style={{ fontSize: 12.5 }}>
          If a booked appointment would fall outside the new hours, nothing changes and you are asked to add leave instead.
        </span>
      </div>
    </>
  );
}

export default function RosterPage() {
  const { providerId } = useParams<{ providerId: string }>();
  const user = useUser();
  const router = useRouter();
  const state = useApi<RosterView>(`/providers/${providerId}/roster`, { live: true });
  const [editing, setEditing] = useState(false);
  const tomorrow = addDays(now(), 1);
  tomorrow.setHours(9, 0, 0, 0);
  const [from, setFrom] = useState(localInput(tomorrow));
  const [to, setTo] = useState(localInput(new Date(tomorrow.getTime() + 4 * 3600_000)));
  const [result, setResult] = useState<LeaveResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    setResult(null);
    setEditing(false);
  }, [providerId]);

  const addLeave = async () => {
    setPending(true);
    setError(null);
    try {
      const res = await api.post<LeaveResult>(`/providers/${providerId}/leave`, { startAt: new Date(from).toISOString(), endAt: new Date(to).toISOString() });
      setResult(res);
      state.reload();
    } catch (e) {
      if (e instanceof ApiError && e.status !== 403) setError(e.detail);
    } finally {
      setPending(false);
    }
  };

  const v = state.data;
  const pending_ = v?.leave.filter((l) => l.status === "pending" && l.conflictCount > 0) ?? [];
  const warn =
    result && result.conflicts.length ? { id: result.leave.id, count: result.conflicts.length } : pending_[0] ? { id: pending_[0].id, count: pending_[0].conflictCount } : null;
  const leaveDays = new Set<number>();
  if (v) {
    const weekEnd = addDaysKey(v.weekStart, 7);
    for (const l of v.leave) {
      for (let key = dayKey(new Date(l.startAt)); key <= dayKey(new Date(l.endAt)) && key < weekEnd; key = addDaysKey(key, 1)) {
        if (key >= v.weekStart) leaveDays.add(weekdayOfKey(key));
      }
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title="Provider availability"
        sub={v ? `${v.provider.code} · ${v.provider.discipline} · week of ${fmtDateLong(v.weekStart)}` : "Loading…"}
        actions={
          v ? (
            <select className="select select-sm" aria-label="Provider" value={providerId} onChange={(e) => router.push(`/rosters/${e.target.value}`)}>
              {v.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code}
                </option>
              ))}
            </select>
          ) : null
        }
      />
      <Loader state={state} label="Loading the roster…">
        {(view) => (
          <div className="stack">
            {warn ? (
              <div className="callout callout-warn" role="alert">
                <IconWarning size={18} />
                <div className="grow">
                  <p className="callout-title">
                    {warn.count} booked appointment{warn.count === 1 ? "" : "s"} fall inside the leave {result ? "you just added" : "waiting to apply"}
                  </p>
                  <p>They have not been changed. Reassign or reschedule each one before the roster change applies — nothing is ever deleted silently.</p>
                </div>
                <Link href={`/rosters/leave/${warn.id}`} className="btn btn-amber btn-sm">
                  Review {warn.count} conflict{warn.count === 1 ? "" : "s"}
                </Link>
              </div>
            ) : result ? (
              <p className="callout callout-success" role="status">
                Leave applied for {fmtDayShort(result.leave.startAt)}, {fmtTime(result.leave.startAt)} – {fmtDayShort(result.leave.endAt)}, {fmtTime(result.leave.endAt)}. No booked
                appointment was affected.
              </p>
            ) : null}
            <div className="grid-main">
              <div className="stack">
                <Card flush>
                  <div className="card-head">
                    <h2 className="card-title">Weekly pattern</h2>
                    {!editing ? (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(true)}>
                        Edit pattern
                      </button>
                    ) : null}
                  </div>
                  {editing ? (
                    <PatternEditor
                      view={view}
                      onCancel={() => setEditing(false)}
                      onSaved={() => {
                        setEditing(false);
                        state.reload();
                      }}
                    />
                  ) : (
                    <div className="table-wrap">
                      <table className="table">
                        <thead>
                          <tr>
                            <th scope="col">Day</th>
                            <th scope="col">Hours</th>
                            <th scope="col">Break</th>
                            <th scope="col" className="right">
                              Slots
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {view.days.map((d) => (
                            <tr key={d.weekday} className={leaveDays.has(d.weekday) ? "warn" : undefined}>
                              <td style={{ fontWeight: 500 }}>{WEEKDAY[d.weekday]}</td>
                              <td className="mono muted">{d.working ? `${d.start} – ${d.end}` : "Not working"}</td>
                              <td className="mono muted">{d.breakStart ? `${d.breakStart} – ${d.breakEnd}` : "—"}</td>
                              <td className="right mono">{d.slots}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <p className="card-foot">Slots are 20-minute units after breaks, the walk-in hold and leave for this week. Highlighted days have leave.</p>
                </Card>
                <Card flush>
                  <div className="card-head">
                    <h2 className="card-title">Leave</h2>
                  </div>
                  {view.leave.length === 0 ? (
                    <p className="muted" style={{ padding: "0 26px 22px", margin: 0 }}>
                      No leave recorded from last week onwards.
                    </p>
                  ) : (
                    <table className="table compact">
                      <tbody>
                        {view.leave.map((l) => (
                          <tr key={l.id}>
                            <td className="mono" style={{ fontSize: 13 }}>
                              {fmtDateTime(l.startAt)} – {fmtDateTime(l.endAt)}
                            </td>
                            <td>{l.status === "pending" ? <Pill tone="amber">Pending</Pill> : <Pill tone="teal">Applied</Pill>}</td>
                            <td className="right">
                              {l.status === "pending" ? <Link href={`/rosters/leave/${l.id}`}>Resolve {l.conflictCount}</Link> : <span className="muted">—</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </Card>
              </div>
              <div className="stack">
                <Card>
                  <CardTitle>Add leave</CardTitle>
                  <Field label="From" htmlFor="from">
                    <input id="from" className="input" type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
                  </Field>
                  <Field label="To" htmlFor="to" error={error}>
                    <input id="to" className={`input${error ? " invalid" : ""}`} type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
                  </Field>
                  <button type="button" className="btn btn-primary btn-block" onClick={addLeave} disabled={pending}>
                    {pending ? "Checking…" : "Check for conflicts"}
                  </button>
                </Card>
                <Dark eyebrow="Scenario 2" tone="amber">
                  <p>A provider changes availability. Conflicting future appointments are flagged for reassignment rather than silently deleted.</p>
                </Dark>
              </div>
            </div>
          </div>
        )}
      </Loader>
    </>
  );
}

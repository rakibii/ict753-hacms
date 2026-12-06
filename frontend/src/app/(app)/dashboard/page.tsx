"use client";

/* Screen 02 · Operational dashboard. GET /dashboard/today; POST /appointments/{id}/check-in. */
import Link from "next/link";
import { useMemo, useState } from "react";
import { IconCalendar, IconPlus } from "@/components/icons";
import { ButtonLink, Card, EmptyState, Loader, PageHeader, Stat, StatusPill } from "@/components/ui";
import { api } from "@/lib/api/client";
import { STATUS_LABEL, fmtDayLong, fmtInt, fmtPct, fmtTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import type { AppointmentStatus, DashboardRow, DashboardToday } from "@/lib/types";

const PAGE = 12;

function RowAction({ row, onCheckIn, busy }: { row: DashboardRow; onCheckIn: (id: number) => void; busy: boolean }) {
  const a = row.appointment;
  switch (row.action) {
    case "check_in":
      return (
        <button type="button" className="btn btn-tint btn-xs" onClick={() => onCheckIn(a.id)} disabled={busy}>
          {busy ? "Checking in…" : "Check in"}
        </button>
      );
    case "mark_attended":
      return <Link href={`/appointments/${a.id}/outcome`}>Mark attended</Link>;
    case "record_outcome":
      return (
        <Link href={`/appointments/${a.id}/outcome`} style={{ color: "var(--amber)" }}>
          Record outcome
        </Link>
      );
    case "view_history":
      return <Link href={`/appointments/${a.id}/outcome`}>View history</Link>;
    case "rebook":
      return <Link href={`/bookings/new?patient=${a.patientCode}&service=${a.serviceId}&provider=${a.providerId}`}>Rebook</Link>;
    default:
      return <Link href={`/appointments/${a.id}`}>View</Link>;
  }
}

function Queue({ data }: { data: DashboardToday }) {
  const [provider, setProvider] = useState("all");
  const [status, setStatus] = useState("all");
  const [showAll, setShowAll] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(
    () => data.rows.filter((r) => (provider === "all" || String(r.appointment.providerId) === provider) && (status === "all" || r.appointment.status === status)),
    [data.rows, provider, status],
  );
  const shown = showAll ? rows : rows.slice(0, PAGE);

  const checkIn = async (id: number) => {
    setBusyId(id);
    setError(null);
    try {
      await api.post(`/appointments/${id}/check-in`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check-in failed.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card flush>
      <div className="card-head">
        <h2 className="card-title">Daily queue</h2>
        <div className="row">
          {data.followUps > 0 ? (
            <Link href="/follow-ups" className="btn btn-amber-tint btn-sm">
              {data.followUps} to follow up
            </Link>
          ) : null}
          <label className="sr-only" htmlFor="q-provider">
            Provider
          </label>
          <select id="q-provider" className="select select-sm" value={provider} onChange={(e) => setProvider(e.target.value)}>
            <option value="all">All providers</option>
            {data.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="q-status">
            Status
          </label>
          <select id="q-status" className="select select-sm" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="all">All statuses</option>
            {(Object.keys(STATUS_LABEL) as AppointmentStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
      </div>
      {error ? (
        <p className="field-error" role="alert" style={{ padding: "0 26px 12px" }}>
          {error}
        </p>
      ) : null}
      {rows.length === 0 ? (
        data.rows.length === 0 ? (
          <EmptyState
            icon={<IconCalendar size={22} />}
            title="No appointments today"
            action={
              <ButtonLink href="/bookings/new" size="sm">
                New booking
              </ButtonLink>
            }
          >
            Nothing is booked at {data.clinicShort} for {fmtDayLong(data.date)}.
          </EmptyState>
        ) : (
          <EmptyState title="Nothing matches these filters">Choose another provider or status.</EmptyState>
        )
      ) : (
        <div className="table-wrap">
          <table className="table" style={{ minWidth: 720 }}>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Patient ref</th>
                <th scope="col">Service</th>
                <th scope="col">Provider</th>
                <th scope="col">Status</th>
                <th scope="col" className="right">
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.appointment.id}>
                  <td className="mono">{fmtTime(r.appointment.startAt)}</td>
                  <td>
                    <Link href={`/appointments/${r.appointment.id}`} className="mono" style={{ fontWeight: 500 }}>
                      {r.appointment.patientCode}
                    </Link>
                  </td>
                  <td>{r.appointment.serviceName}</td>
                  <td className="muted">{r.appointment.providerCode}</td>
                  <td>
                    <StatusPill status={r.appointment.status} />
                  </td>
                  <td className="right nowrap">
                    <RowAction row={r} onCheckIn={checkIn} busy={busyId === r.appointment.id} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="card-foot row-between">
        <span>
          Showing {shown.length} of {rows.length}. You see this clinic only — the server rejects a request for any other.
        </span>
        {rows.length > PAGE ? (
          <button type="button" className="link-btn" onClick={() => setShowAll((s) => !s)}>
            {showAll ? "Show fewer" : `Show all ${rows.length}`}
          </button>
        ) : null}
      </div>
    </Card>
  );
}

export default function DashboardPage() {
  const user = useUser();
  const state = useApi<DashboardToday>("/dashboard/today", { live: true });
  const d = state.data;

  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user).replace("Clinic manager", `Clinic manager · ${user.clinicShort ?? ""}`)}
        title={d ? fmtDayLong(d.date) : "Today"}
        sub={d ? `${d.providersRostered} providers rostered · ${fmtInt(d.bookableSlots)} bookable slots` : "Loading today's schedule…"}
        actions={
          <ButtonLink href="/bookings/new">
            <IconPlus /> New booking
          </ButtonLink>
        }
      />
      <Loader state={state} label="Loading today's queue…" errorTitle="The dashboard could not load">
        {(data) => {
          const r = data.capacityAtRisk;
          const total = Math.max(1, r.expectedToAttend + r.estimatedNoShows + r.unusedSlots);
          return (
            <>
              <div className="grid-12 mb-20">
                <section className="risk" style={{ gridColumn: "span 5" }} aria-label="Capacity at risk today">
                  <p className="eyebrow">Capacity at risk today</p>
                  <p className="risk-value">
                    {Math.round(r.hours)}
                    <small> hours</small>
                  </p>
                  <p className="risk-text">
                    {r.unusedSlots} unused slots plus an estimated {r.estimatedNoShows} no-shows, against today&apos;s roster.
                  </p>
                  <div className="risk-bar" aria-hidden="true">
                    <span style={{ flex: r.expectedToAttend / total, background: "var(--teal)" }} />
                    <span style={{ flex: r.estimatedNoShows / total, background: "var(--amber)" }} />
                    <span style={{ flex: r.unusedSlots / total, background: "#3c3930" }} />
                  </div>
                  <div className="risk-legend">
                    <span>
                      <i style={{ background: "var(--teal)" }} />
                      {r.expectedToAttend} expected to attend
                    </span>
                    <span>
                      <i style={{ background: "var(--amber)" }} />
                      {r.estimatedNoShows} estimated no-show
                    </span>
                    <span>
                      <i style={{ background: "#3c3930" }} />
                      {r.unusedSlots} unbooked
                    </span>
                  </div>
                </section>
                <div className="tiles-3" style={{ gridColumn: "span 7" }}>
                  <Stat label="Booked" value={data.booked} note={`of ${data.bookableSlots} slots`} />
                  <Stat label="Unused slots" value={data.unusedSlots} note={`${Math.round((data.unusedSlots / Math.max(1, data.bookableSlots)) * 100)}% of the day`} />
                  <Stat label="Checked in" value={data.checkedIn} note="so far today" />
                  <Stat label="No-show rate" value={fmtPct(data.noShowRate12m)} note="12-month average" />
                  <Stat label="Needs follow-up" value={data.followUps} note="not yet rebooked" />
                  <Stat label="Reminders due" value={data.remindersDueTomorrow} note="queued for tomorrow" />
                </div>
              </div>
              <Queue data={data} />
            </>
          );
        }}
      </Loader>
    </>
  );
}

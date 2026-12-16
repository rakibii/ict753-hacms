"use client";

/* Screen 18 · Provider and lead-time breakdown. GET /kpis/breakdown?clinic&service&period. Aggregates only. */
import { useState } from "react";
import { RateBars } from "@/components/charts";
import { ButtonLink, Card, CardTitle, Loader, PageHeader, TableWrap } from "@/components/ui";
import { downloadText, qs } from "@/lib/api/client";
import { SERVICE_NAMES, fmtDateLong, fmtInt, fmtPct } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import { addDaysKey } from "@/lib/time";
import type { BreakdownResponse, ClinicView } from "@/lib/types";

export default function BreakdownPage() {
  const user = useUser();
  const clinics = useApi<ClinicView[]>("/clinics");
  const [clinic, setClinic] = useState<number>(user.clinicId ?? 1);
  const [service, setService] = useState("all");
  const [period, setPeriod] = useState("12m");
  const state = useApi<BreakdownResponse>(`/kpis/breakdown${qs({ clinic, service, period })}`);
  const d = state.data;

  const exportCsv = () => {
    if (!d) return;
    const rows = [
      ["provider", "eligible_appointments", "no_show_rate_pct", "utilisation_pct", "unused_hours"],
      ...d.byProvider.map((p) => [p.code, p.appointments, (p.noShowRate * 100).toFixed(2), (p.utilisation * 100).toFixed(2), Math.round(p.unusedHours)]),
      ["Clinic total", d.totals.appointments, (d.totals.noShowRate * 100).toFixed(2), (d.totals.utilisation * 100).toFixed(2), Math.round(d.totals.unusedHours)],
      [],
      ["lead_time_band", "share_of_eligible_pct", "no_show_rate_pct"],
      ...d.byLead.map((b) => [b.band, (b.share * 100).toFixed(1), (b.rate * 100).toFixed(2)]),
    ];
    downloadText(`hacms-breakdown-${d.clinicId}-${period}.csv`, rows.map((r) => r.join(",")).join("\n") + "\n");
  };

  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user, "Analytics")}
        title="Provider and lead-time breakdown"
        sub={
          d
            ? `${d.clinicName} · ${d.periodLabel.replace("Last ", "")} to ${fmtDateLong(addDaysKey(d.to, -1))} · ${fmtInt(d.totals.appointments)} eligible appointments`
            : "Loading…"
        }
        actions={
          <ButtonLink href="/analytics" variant="white">
            All analytics
          </ButtonLink>
        }
      />
      <div className="filters">
        <label className="filter-label" htmlFor="clinic">
          Clinic
        </label>
        <select id="clinic" className="select select-sm" value={clinic} onChange={(e) => setClinic(Number(e.target.value))}>
          {clinics.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <label className="filter-label" htmlFor="service">
          Service
        </label>
        <select id="service" className="select select-sm" value={service} onChange={(e) => setService(e.target.value)}>
          <option value="all">All services</option>
          {SERVICE_NAMES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <label className="filter-label" htmlFor="period">
          Period
        </label>
        <select id="period" className="select select-sm" value={period} onChange={(e) => setPeriod(e.target.value)}>
          <option value="12m">Last 12 months</option>
          <option value="6m">Last 6 months</option>
          <option value="3m">Last 3 months</option>
          <option value="1m">Last 30 days</option>
        </select>
        <button type="button" className="btn btn-white btn-sm" style={{ marginLeft: "auto" }} onClick={exportCsv} disabled={!d}>
          Download CSV
        </button>
      </div>
      <Loader state={state} label="Calculating the breakdown…">
        {(b) => {
          const median = b.totals.medianLeadDays;
          return (
            <div className="grid-main">
              <Card flush>
                <div className="card-head">
                  <h2 className="card-title">By provider</h2>
                </div>
                <TableWrap label="By provider">
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">Provider</th>
                        <th scope="col" className="right">
                          Appts
                        </th>
                        <th scope="col" className="right">
                          No-show
                        </th>
                        <th scope="col" className="right">
                          Util.
                        </th>
                        <th scope="col" className="right">
                          Unused
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {b.byProvider.map((p) => (
                        <tr key={p.providerId}>
                          <td>{p.code}</td>
                          <td className="right mono muted">{fmtInt(p.appointments)}</td>
                          <td className="right mono muted">{fmtPct(p.noShowRate)}</td>
                          <td className="right mono muted">{fmtPct(p.utilisation)}</td>
                          <td className="right mono muted">{fmtInt(p.unusedHours)} h</td>
                        </tr>
                      ))}
                      <tr className="total">
                        <td>Clinic total</td>
                        <td className="right mono">{fmtInt(b.totals.appointments)}</td>
                        <td className="right mono">{fmtPct(b.totals.noShowRate)}</td>
                        <td className="right mono">{fmtPct(b.totals.utilisation)}</td>
                        <td className="right mono">{fmtInt(b.totals.unusedHours)} h</td>
                      </tr>
                    </tbody>
                  </table>
                </TableWrap>
                <p className="card-foot">Aggregates only. HACMS gives no individual patient risk scores.</p>
              </Card>
              <Card>
                <CardTitle sub="Fixed 0–40% scale. Share of appointments in each band shown under its label.">No-show rate by booking lead time</CardTitle>
                <RateBars
                  title="No-show rate by booking lead time"
                  max={0.4}
                  rows={b.byLead.map((l) => ({ label: l.band, value: l.rate, sub: `${Math.round(l.share * 100)}% of appts` }))}
                />
                <p className="muted" style={{ fontSize: 12.5, margin: "18px 0 0", paddingTop: 14, borderTop: "1px solid var(--line-soft)" }}>
                  Median lead time {median.toFixed(1)} days. Longer waits between booking and appointment go with more no-shows.
                </p>
              </Card>
            </div>
          );
        }}
      </Loader>
    </>
  );
}

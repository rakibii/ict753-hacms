"use client";

/* Screen 17 · Management analytics. GET /kpis?clinics&service&period; GET /kpis/export.csv. Scenario 4. */
import { useState } from "react";
import { RateBars, TrendLines } from "@/components/charts";
import { IconArrowRight, IconChart } from "@/components/icons";
import { ButtonLink, Card, CardTitle, EmptyState, Loader, PageHeader, Stat } from "@/components/ui";
import { api, downloadText, qs } from "@/lib/api/client";
import { SERVICE_NAMES, fmtDateLong, fmtInt, fmtPct } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import { addDaysKey } from "@/lib/time";
import type { ClinicView, KpiResponse } from "@/lib/types";

export default function AnalyticsPage() {
  const user = useUser();
  const clinics = useApi<ClinicView[]>("/clinics");
  const [chosen, setChosen] = useState<number[] | null>(null);
  const [service, setService] = useState("all");
  const [period, setPeriod] = useState("12m");
  const all = clinics.data?.map((c) => c.id) ?? [];
  const selected = chosen ?? all;
  const path = clinics.data ? `/kpis${qs({ clinics: selected.join(","), service, period })}` : null;
  const state = useApi<KpiResponse>(path);

  const toggle = (id: number) => {
    const base = chosen ?? all;
    const next = base.includes(id) ? base.filter((x) => x !== id) : [...base, id].sort();
    if (next.length) setChosen(next);
  };

  const exportCsv = async () => {
    const csv = await api.get<string>(`/kpis/export.csv${qs({ clinics: selected.join(","), service, period })}`);
    downloadText(`hacms-kpis-${period}.csv`, csv);
  };

  const k = state.data;
  const scopeNote = (n: number) => (n === all.length ? (n === 3 ? "all three clinics" : "all clinics") : `${n} clinic${n === 1 ? "" : "s"} selected`);

  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title="Management analytics"
        sub={k ? `${k.periodLabel.replace("Last ", "")} to ${fmtDateLong(addDaysKey(k.to, -1))} · ${fmtInt(k.totals.eligible)} eligible appointments` : "Loading…"}
        actions={
          <>
            <button type="button" className="btn btn-white" onClick={exportCsv} disabled={!k}>
              Download CSV
            </button>
            <ButtonLink href="/analytics/breakdown" variant="white">
              By provider and lead time <IconArrowRight />
            </ButtonLink>
          </>
        }
      />
      <div className="filters">
        <span className="filter-label">Clinics</span>
        {clinics.data?.map((c) => (
          <button key={c.id} type="button" className="chip-toggle" aria-pressed={selected.includes(c.id)} onClick={() => toggle(c.id)}>
            {c.shortName}
          </button>
        ))}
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
      </div>
      <Loader state={state} label="Calculating KPIs…">
        {(d) =>
          d.totals.eligible === 0 ? (
            <Card>
              <EmptyState icon={<IconChart size={22} />} title="No eligible appointments">
                Nothing matches this clinic, service and period. Widen the period or choose another clinic.
              </EmptyState>
            </Card>
          ) : (
            <div className="stack">
              <div className="tiles-3">
                <Stat label="No-show rate" value={fmtPct(d.totals.noShowRate)} note={scopeNote(d.clinics.length)} />
                <Stat label="Utilisation" value={fmtPct(d.totals.utilisation)} note="occupied ÷ available" />
                <Stat label="Unused capacity" value={`${fmtInt(d.totals.unusedHours)} h`} note="rostered, not occupied" />
                <Stat label="Cancellation rate" value={fmtPct(d.totals.cancellationRate)} note="cancelled and late ÷ scheduled" />
                <Stat label="Median lead time" value={`${d.totals.medianLeadDays.toFixed(1)} d`} note="booking to appointment" />
                <Stat label="Average delay" value={`${d.totals.averageDelayMinutes.toFixed(1)} min`} note="start time to seen, where recorded" />
              </div>
              <div className="grid-main">
                <Card>
                  <CardTitle sub={`Share of eligible appointments, on a fixed 0–30% scale. Every weekday sits near the period average of ${fmtPct(d.totals.noShowRate)}.`}>
                    No-show rate by weekday
                  </CardTitle>
                  <RateBars title="No-show rate by weekday" max={0.3} rows={d.byWeekday.map((w) => ({ label: w.weekday, value: w.rate }))} />
                </Card>
                <Card flush>
                  <div className="card-head">
                    <h2 className="card-title">Clinic comparison</h2>
                  </div>
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">Clinic</th>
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
                      {d.perClinic.map((c) => (
                        <tr key={c.clinicId}>
                          <td>{c.name}</td>
                          <td className="right mono muted">{fmtPct(c.kpi.noShowRate)}</td>
                          <td className="right mono muted">{fmtPct(c.kpi.utilisation)}</td>
                          <td className="right mono muted nowrap">{fmtInt(c.kpi.unusedHours)} h</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="card-foot" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
                    One definition each: no-show rate is no-shows ÷ eligible scheduled appointments; utilisation is occupied ÷ available minutes.
                  </p>
                </Card>
              </div>
              <Card>
                <CardTitle sub="Each selected clinic on the same definition, month by month.">No-show rate by month</CardTitle>
                <TrendLines
                  title="No-show rate by month and clinic"
                  labels={d.byMonth.map((m) => m.label)}
                  series={d.perClinic.map((c) => ({ label: c.shortName, data: d.byMonth.map((m) => m.rates[c.clinicId] ?? null) }))}
                />
              </Card>
            </div>
          )
        }
      </Loader>
    </>
  );
}

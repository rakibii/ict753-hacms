"use client";

/* Screen 17 · Management analytics. GET /kpis?clinics&service&provider&weekday&lead&period; GET /kpis/export.csv. Scenario 4. */
import { useEffect, useState } from "react";
import { RateBars, TrendLines } from "@/components/charts";
import { IconArrowRight, IconChart } from "@/components/icons";
import { ButtonLink, Card, CardTitle, EmptyState, Loader, PageHeader, Stat, TableWrap } from "@/components/ui";
import { api, downloadText, qs } from "@/lib/api/client";
import { LEAD_BANDS, SERVICE_NAMES, WEEKDAY_NAMES, fmtDateLong, fmtInt, fmtPct } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import { addDaysKey } from "@/lib/time";
import type { ClinicView, KpiResponse } from "@/lib/types";

/** The top of a chart's scale: the first 10% step that holds its highest rate. */
const scaleFor = (highest: number) => Math.min(1, Math.ceil(highest * 10 - 1e-9) / 10);
/** Weekday bars keep the design's 0–30% scale unless a small selection goes beyond it. */
const barScale = (d: KpiResponse) => Math.max(0.3, scaleFor(Math.max(0, ...d.byWeekday.map((w) => w.rate))));
/** The same for the lines, with room above the highest point. */
const lineScale = (d: KpiResponse) => Math.max(0.35, scaleFor(Math.max(0, ...d.byMonth.flatMap((m) => Object.values(m.rates).map((r) => r ?? 0))) + 0.03));

export default function AnalyticsPage() {
  const user = useUser();
  const clinics = useApi<ClinicView[]>("/clinics");
  const [chosen, setChosen] = useState<number[] | null>(null);
  const [service, setService] = useState("all");
  const [period, setPeriod] = useState("12m");
  const [provider, setProvider] = useState("all");
  const [weekday, setWeekday] = useState("all");
  const [lead, setLead] = useState("all");
  const all = clinics.data?.map((c) => c.id) ?? [];
  const selected = chosen ?? all;
  const query = qs({ clinics: selected.join(","), service, provider, weekday, lead, period });
  const state = useApi<KpiResponse>(clinics.data ? `/kpis${query}` : null);
  const k = state.data;

  // The provider list comes with the figures; keep the last one while the next figures load.
  const [providers, setProviders] = useState<KpiResponse["providers"]>([]);
  useEffect(() => {
    if (k) setProviders(k.providers);
  }, [k]);
  const openDays = [...new Set(clinics.data?.flatMap((c) => c.openDays))].sort();

  const toggle = (id: number) => {
    const base = chosen ?? all;
    const next = base.includes(id) ? base.filter((x) => x !== id) : [...base, id].sort();
    if (!next.length) return;
    setChosen(next);
    if (providers.some((p) => String(p.id) === provider && !next.includes(p.clinicId))) setProvider("all");
  };

  const filtered = [service, provider, weekday, lead].some((v) => v !== "all");
  const clearFilters = () => {
    setService("all");
    setProvider("all");
    setWeekday("all");
    setLead("all");
  };

  const exportCsv = async () => {
    const csv = await api.get<string>(`/kpis/export.csv${query}`);
    downloadText(`hacms-kpis-${period}.csv`, csv);
  };

  const scopeNote = (n: number) => (n === all.length ? (n === 3 ? "all three clinics" : "all clinics") : `${n} clinic${n === 1 ? "" : "s"} selected`);
  // Rostered time has no service or lead time, so with those filters utilisation is the share these appointments used.
  const partOfTime = service !== "all" || lead !== "all";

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
        <span className="filter-pair">
          <label className="filter-label" htmlFor="service">
            Service
          </label>
          <select id="service" className="select select-sm" value={service} onChange={(e) => setService(e.target.value)}>
            <option value="all">All services</option>
            {SERVICE_NAMES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </span>
        <span className="filter-pair">
          <label className="filter-label" htmlFor="period">
            Period
          </label>
          <select id="period" className="select select-sm" value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="12m">Last 12 months</option>
            <option value="6m">Last 6 months</option>
            <option value="3m">Last 3 months</option>
            <option value="1m">Last 30 days</option>
          </select>
        </span>
        <span className="filter-pair">
          <label className="filter-label" htmlFor="provider">
            Provider
          </label>
          <select id="provider" className="select select-sm" value={provider} onChange={(e) => setProvider(e.target.value)}>
            <option value="all">All providers</option>
            {clinics.data
              ?.filter((c) => providers.some((p) => p.clinicId === c.id))
              .map((c) => (
                <optgroup key={c.id} label={c.shortName}>
                  {providers
                    .filter((p) => p.clinicId === c.id)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code}
                      </option>
                    ))}
                </optgroup>
              ))}
          </select>
        </span>
        <span className="filter-pair">
          <label className="filter-label" htmlFor="weekday">
            Weekday
          </label>
          <select id="weekday" className="select select-sm" value={weekday} onChange={(e) => setWeekday(e.target.value)}>
            <option value="all">All weekdays</option>
            {openDays.map((d) => (
              <option key={d} value={d}>
                {WEEKDAY_NAMES[d]}
              </option>
            ))}
          </select>
        </span>
        <span className="filter-pair">
          <label className="filter-label" htmlFor="lead">
            Booked ahead
          </label>
          <select id="lead" className="select select-sm" value={lead} onChange={(e) => setLead(e.target.value)}>
            <option value="all">Any lead time</option>
            {LEAD_BANDS.map((b) => (
              <option key={b.key} value={b.key}>
                {b.band}
              </option>
            ))}
          </select>
        </span>
        {filtered ? (
          <button type="button" className="btn btn-white btn-sm" onClick={clearFilters}>
            Clear filters
          </button>
        ) : null}
      </div>
      <Loader state={state} label="Calculating KPIs…">
        {(d) =>
          d.totals.eligible === 0 ? (
            <Card>
              <EmptyState icon={<IconChart size={22} />} title="No eligible appointments">
                Nothing matches these filters. Widen the period or clear a filter.
              </EmptyState>
            </Card>
          ) : (
            <div className="stack">
              <div className="tiles-3">
                <Stat label="No-show rate" value={fmtPct(d.totals.noShowRate)} note={d.providers.find((p) => p.id === d.provider)?.code ?? scopeNote(d.clinics.length)} />
                <Stat label="Utilisation" value={fmtPct(d.totals.utilisation)} note={partOfTime ? "used by these appointments ÷ available" : "occupied ÷ available"} />
                <Stat label="Unused capacity" value={`${fmtInt(d.totals.unusedHours)} h`} note={partOfTime ? "not used by these appointments" : "rostered, not occupied"} />
                <Stat label="Cancellation rate" value={fmtPct(d.totals.cancellationRate)} note="cancelled and late ÷ scheduled" />
                <Stat label="Median lead time" value={`${d.totals.medianLeadDays.toFixed(1)} d`} note="booking to appointment" />
                <Stat label="Average delay" value={`${d.totals.averageDelayMinutes.toFixed(1)} min`} note="start time to seen, where recorded" />
              </div>
              <div className="grid-main">
                <Card>
                  <CardTitle sub={`Share of eligible appointments, on a 0–${Math.round(barScale(d) * 100)}% scale. The average for this selection is ${fmtPct(d.totals.noShowRate)}.`}>
                    No-show rate by weekday
                  </CardTitle>
                  <RateBars title="No-show rate by weekday" max={barScale(d)} rows={d.byWeekday.map((w) => ({ label: w.weekday, value: w.rate }))} />
                </Card>
                <Card flush>
                  <div className="card-head">
                    <h2 className="card-title">Clinic comparison</h2>
                  </div>
                  <TableWrap label="Clinic comparison">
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
                            {c.kpi.eligible ? (
                              <>
                                <td className="right mono muted">{fmtPct(c.kpi.noShowRate)}</td>
                                <td className="right mono muted">{fmtPct(c.kpi.utilisation)}</td>
                                <td className="right mono muted nowrap">{fmtInt(c.kpi.unusedHours)} h</td>
                              </>
                            ) : (
                              <td className="right muted" colSpan={3}>
                                No appointments match
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableWrap>
                  <p className="card-foot" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
                    One definition each: no-show rate is no-shows ÷ eligible scheduled appointments; utilisation is occupied ÷ available minutes.
                  </p>
                </Card>
              </div>
              <Card>
                <CardTitle sub="Each selected clinic on the same definition, month by month.">No-show rate by month</CardTitle>
                <TrendLines
                  title="No-show rate by month and clinic"
                  max={lineScale(d)}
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

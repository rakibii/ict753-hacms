"use client";

/* Screen 20 · Saved scenarios. GET /scenarios; GET /scenarios/{id}. Scenario 5, objective O4. */
import { useEffect, useState } from "react";
import { IconInfo, IconList, IconPlus } from "@/components/icons";
import { ButtonLink, Card, EmptyState, KV, Loader, PageHeader } from "@/components/ui";
import { api, downloadText } from "@/lib/api/client";
import { describeAssumptions, fmtDateTime, fmtDateTimeYear, fmtPct, fmtPts, fmtSigned } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import type { ScenarioBaseline, ScenarioRun } from "@/lib/types";
import { METRIC_ROWS, deltaClass } from "../metrics";

export default function ScenariosPage() {
  const user = useUser();
  const runs = useApi<ScenarioRun[]>("/scenarios");
  const baseline = useApi<ScenarioBaseline>("/scenarios/baseline");
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    if (selected == null && runs.data?.length) setSelected(runs.data[0].id);
  }, [runs.data, selected]);

  const run = runs.data?.find((r) => r.id === selected);
  const b = baseline.data;
  const row = (key: "noShowRate" | "utilisation" | "meanWaitMinutes") => METRIC_ROWS.find((r) => r.key === key)!;

  const exportRun = async (r: ScenarioRun) => {
    const csv = await api.get<string>(`/scenarios/${r.id}/export.csv`);
    downloadText(`hacms-scenario-${r.number}.csv`, csv);
  };

  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user, "Capacity planning")}
        title="Saved scenarios"
        sub="Each what-if run is stored with its assumptions, so any result can be reproduced"
        actions={
          <ButtonLink href="/capacity">
            <IconPlus /> New scenario
          </ButtonLink>
        }
      />
      <Loader state={runs} label="Loading saved runs…">
        {(list) =>
          list.length === 0 ? (
            <Card>
              <EmptyState
                icon={<IconList size={22} />}
                title="No saved runs yet"
                action={
                  <ButtonLink href="/capacity" size="sm">
                    Run a scenario
                  </ButtonLink>
                }
              >
                Each run in Capacity planning is saved here with its assumptions.
              </EmptyState>
            </Card>
          ) : (
            <div className="grid-main">
              <Card flush>
                <div className="card-head">
                  <div>
                    <h2 className="card-title">Runs</h2>
                    {b ? (
                      <p className="card-sub">
                        Change against the baseline of {fmtPct(b.metrics.noShowRate)} no-show, {fmtPct(b.metrics.utilisation)} utilisation and a{" "}
                        {b.metrics.meanWaitMinutes.toFixed(1)}-minute mean wait.
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="table-wrap">
                  <table className="table" style={{ minWidth: 560 }}>
                    <thead>
                      <tr>
                        <th scope="col">Run</th>
                        <th scope="col">Assumptions</th>
                        <th scope="col" className="right">
                          No-show
                        </th>
                        <th scope="col" className="right">
                          Util.
                        </th>
                        <th scope="col" className="right">
                          Wait
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((r) => {
                        const dn = r.result.noShowRate - r.baseline.noShowRate;
                        const du = r.result.utilisation - r.baseline.utilisation;
                        const dw = r.result.meanWaitMinutes - r.baseline.meanWaitMinutes;
                        return (
                          <tr key={r.id} className={`row-link${selected === r.id ? " selected" : ""}`} onClick={() => setSelected(r.id)}>
                            <td>
                              <button
                                type="button"
                                className="link-btn"
                                style={{ color: "var(--ink)", fontWeight: 600, fontSize: 14 }}
                                onClick={() => setSelected(r.id)}
                                aria-pressed={selected === r.id}
                              >
                                #{r.number}
                              </button>
                              <span className="table-sub">{fmtDateTime(r.createdAt)}</span>
                            </td>
                            <td style={{ maxWidth: 220 }}>{describeAssumptions(r.assumptions, r.baselineAssumptions)}</td>
                            <td className={`right mono nowrap ${deltaClass(row("noShowRate"), dn)}`}>{fmtPts(dn)}</td>
                            <td className={`right mono nowrap ${deltaClass(row("utilisation"), du)}`}>{fmtPts(du)}</td>
                            <td className={`right mono nowrap ${deltaClass(row("meanWaitMinutes"), dw)}`}>{fmtSigned(dw, " min", 1)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
              <div className="stack">
                <div className="callout callout-warn">
                  <IconInfo size={17} />
                  <p>
                    <strong>Estimates, not measured outcomes.</strong> No run changes a live appointment.
                  </p>
                </div>
                {run ? (
                  <Card>
                    <div className="row-between" style={{ marginBottom: 4 }}>
                      <h2 className="card-title">Run #{run.number}</h2>
                      <span className="muted" style={{ fontSize: 12 }}>
                        Selected
                      </span>
                    </div>
                    <p className="card-sub" style={{ marginBottom: 12 }}>
                      {fmtDateTimeYear(run.createdAt)} · {run.createdByName}
                    </p>
                    <KV
                      rows={[
                        ["Reminder coverage", `${Math.round(run.assumptions.reminderCoverage * 100)}% (baseline ${Math.round(run.baselineAssumptions.reminderCoverage * 100)}%)`],
                        ["Review length", `${run.assumptions.reviewMinutes} min (baseline ${run.baselineAssumptions.reviewMinutes} min)`],
                        ["Walk-in slots", `${run.assumptions.walkInSlots} a day (baseline ${run.baselineAssumptions.walkInSlots})`],
                        ["Overbooking", run.assumptions.overbooking ? "Simulated, 2 peak hours" : "Off"],
                        ["Baseline period", run.baselinePeriod],
                        ["Data", run.data],
                      ]}
                    />
                    <div className="actions" style={{ flexDirection: "column", alignItems: "stretch" }}>
                      <ButtonLink href={`/capacity?run=${run.id}`}>Open in capacity planning</ButtonLink>
                      <button type="button" className="btn btn-secondary" style={{ alignSelf: "flex-start" }} onClick={() => exportRun(run)}>
                        Download CSV
                      </button>
                    </div>
                  </Card>
                ) : null}
              </div>
            </div>
          )
        }
      </Loader>
    </>
  );
}

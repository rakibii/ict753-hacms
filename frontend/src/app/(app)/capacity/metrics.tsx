"use client";

/** The baseline-versus-scenario table shared by Capacity planning and Saved scenarios. */
import { TableWrap } from "@/components/ui";
import type { ScenarioMetrics } from "@/lib/types";
import { fmtInt, fmtPct, fmtPts, fmtSigned } from "@/lib/format";

type Row = { label: string; key: keyof ScenarioMetrics; fmt: (v: number) => string; delta: (d: number) => string; goodWhen: "lower" | "higher" };

export const METRIC_ROWS: Row[] = [
  { label: "No-show rate", key: "noShowRate", fmt: (v) => fmtPct(v), delta: (d) => fmtPts(d), goodWhen: "lower" },
  { label: "Utilisation", key: "utilisation", fmt: (v) => fmtPct(v), delta: (d) => fmtPts(d), goodWhen: "higher" },
  { label: "Unused capacity", key: "unusedHours", fmt: (v) => `${fmtInt(v)} h`, delta: (d) => fmtSigned(Math.round(d), " h"), goodWhen: "lower" },
  { label: "Unserved requests, 14 days", key: "unservedRequests", fmt: (v) => fmtInt(v), delta: (d) => fmtSigned(Math.round(d)), goodWhen: "lower" },
  { label: "Mean patient wait", key: "meanWaitMinutes", fmt: (v) => `${v.toFixed(1)} min`, delta: (d) => fmtSigned(d, " min", 1), goodWhen: "lower" },
];

export function deltaClass(row: Row, d: number): string {
  const threshold = row.key === "noShowRate" || row.key === "utilisation" ? 0.0005 : row.key === "meanWaitMinutes" ? 0.05 : 0.5;
  if (Math.abs(d) < threshold) return "delta-flat";
  const good = row.goodWhen === "lower" ? d < 0 : d > 0;
  return good ? "delta-good" : "delta-bad";
}

export function MetricRows({ baseline, result }: { baseline: ScenarioMetrics; result: ScenarioMetrics | null }) {
  return (
    <TableWrap label="Baseline and scenario">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Measure</th>
            <th scope="col" className="right">
              Baseline
            </th>
            <th scope="col" className="right">
              Scenario
            </th>
            <th scope="col" className="right">
              Change
            </th>
          </tr>
        </thead>
        <tbody>
          {METRIC_ROWS.map((row) => {
            const base = baseline[row.key];
            const value = result ? result[row.key] : null;
            const d = value == null ? null : value - base;
            return (
              <tr key={row.key}>
                <td>{row.label}</td>
                <td className="right mono muted">{row.fmt(base)}</td>
                <td className="right mono" style={{ fontWeight: 600 }}>
                  {value == null ? "—" : row.fmt(value)}
                </td>
                <td className={`right mono ${d == null ? "muted" : deltaClass(row, d)}`}>{d == null ? "—" : row.delta(d)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableWrap>
  );
}

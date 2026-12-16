"use client";

/**
 * Chart.js charts in the canvas style: teal bars on a light track with the
 * value printed at the end, and one line per clinic. Each chart carries a
 * visually hidden table with the same numbers for screen readers.
 */
import { BarElement, CategoryScale, Chart as ChartJS, Legend, LineElement, LinearScale, PointElement, Tooltip, type ChartOptions, type Plugin } from "chart.js";
import { Bar, Line } from "react-chartjs-2";

ChartJS.register(CategoryScale, LinearScale, BarElement, LineElement, PointElement, Tooltip, Legend);
ChartJS.defaults.font.family = "Inter, system-ui, sans-serif";
ChartJS.defaults.font.size = 12;
ChartJS.defaults.color = "#64604F";

const TEAL = "#0B5C52";
const TRACK = "#EBE7DF";
const INK = "#1A1915";

export interface BarDatum {
  label: string;
  value: number; // 0..1
  sub?: string;
}

const pct = (v: number, digits = 1) => `${(v * 100).toFixed(digits)}%`;

/** Prints each bar's value to the right of the chart area. */
const valueLabels: Plugin<"bar"> = {
  id: "valueLabels",
  afterDatasetsDraw(chart) {
    const meta = chart.getDatasetMeta(0);
    const { ctx } = chart;
    ctx.save();
    ctx.font = '500 12.5px "IBM Plex Mono", monospace';
    ctx.fillStyle = INK;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    meta.data.forEach((bar, i) => {
      const v = chart.data.datasets[0].data[i] as number;
      ctx.fillText(pct(v / 100), chart.width - 2, bar.y);
    });
    ctx.restore();
  },
};

export function RateBars({ rows, max, title }: { rows: BarDatum[]; max: number; title: string }) {
  const labels = rows.map((r) => (r.sub ? [r.label, r.sub] : r.label));
  const values = rows.map((r) => Math.round(r.value * 1000) / 10);
  const maxPct = max * 100;
  const options: ChartOptions<"bar"> = {
    indexAxis: "y",
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    layout: { padding: { right: 64 } },
    plugins: {
      legend: { display: false },
      tooltip: {
        filter: (item) => item.datasetIndex === 0,
        callbacks: { label: (item) => ` ${Number(item.raw).toFixed(1)}%` },
      },
    },
    scales: {
      x: {
        stacked: true,
        min: 0,
        max: maxPct,
        ticks: { stepSize: maxPct <= 30 ? 10 : 10, callback: (v) => `${v}%`, font: { family: '"IBM Plex Mono", monospace', size: 11 } },
        grid: { display: false },
        border: { display: false },
      },
      y: {
        stacked: true,
        grid: { display: false },
        border: { display: false },
        ticks: { color: INK, font: { size: 13 }, padding: 10 },
      },
    },
  };
  const data = {
    labels,
    datasets: [
      { data: values, backgroundColor: TEAL, borderRadius: 3, barThickness: 14, borderSkipped: false as const },
      { data: values.map((v) => Math.max(0, maxPct - v)), backgroundColor: TRACK, borderRadius: 3, barThickness: 14, borderSkipped: false as const },
    ],
  };
  return (
    <figure style={{ margin: 0 }}>
      <div
        className="chart-box"
        style={{ height: rows.length * (rows.some((r) => r.sub) ? 48 : 34) + 36 }}
        role="img"
        aria-label={`${title}: ${rows.map((r) => `${r.label} ${pct(r.value)}`).join(", ")}`}
      >
        <Bar options={options} data={data} plugins={[valueLabels]} aria-hidden />
      </div>
      <div className="sr-only">
        <table>
          <caption>{title}</caption>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                <td>{pct(r.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

const LINE_COLOURS = ["#0B5C52", "#8A5A04", "#1A1915", "#5B8F87", "#B5832A"];

export function TrendLines({ labels, series, title, max = 0.35 }: { labels: string[]; series: { label: string; data: (number | null)[] }[]; title: string; max?: number }) {
  const options: ChartOptions<"line"> = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { position: "bottom", align: "start", labels: { boxWidth: 10, boxHeight: 10, usePointStyle: false, color: INK } },
      tooltip: { callbacks: { label: (item) => ` ${item.dataset.label}: ${item.raw == null ? "no data" : `${Number(item.raw).toFixed(1)}%`}` } },
    },
    scales: {
      y: {
        min: 0,
        max: max * 100,
        ticks: { callback: (v) => `${v}%`, font: { family: '"IBM Plex Mono", monospace', size: 11 } },
        grid: { color: "#EFEBE4" },
        border: { display: false },
      },
      x: { grid: { display: false }, border: { color: "#E2DED6" }, ticks: { font: { size: 11 } } },
    },
  };
  const data = {
    labels,
    datasets: series.map((s, i) => ({
      label: s.label,
      data: s.data.map((v) => (v == null ? null : Math.round(v * 1000) / 10)),
      borderColor: LINE_COLOURS[i % LINE_COLOURS.length],
      backgroundColor: LINE_COLOURS[i % LINE_COLOURS.length],
      borderWidth: 2,
      pointRadius: 2.5,
      tension: 0.25,
      spanGaps: true,
    })),
  };
  return (
    <figure style={{ margin: 0 }}>
      <div className="chart-box" style={{ height: 260 }} role="img" aria-label={title}>
        <Line options={options} data={data} aria-hidden />
      </div>
      <div className="sr-only">
        <table>
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              {series.map((s) => (
                <th scope="col" key={s.label}>
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {labels.map((l, i) => (
              <tr key={l}>
                <th scope="row">{l}</th>
                {series.map((s) => (
                  <td key={s.label}>{s.data[i] == null ? "no data" : pct(s.data[i] as number)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

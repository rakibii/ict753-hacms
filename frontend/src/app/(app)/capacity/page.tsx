"use client";

/* Screen 19 · Capacity planning. POST /scenarios (runs and saves). Scenario 5. Every result is an estimate. */
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { IconArrowRight, IconInfo } from "@/components/icons";
import { ButtonLink, Card, CardTitle, Loader, PageHeader } from "@/components/ui";
import { ApiError, api } from "@/lib/api/client";
import { fmtDateTimeYear } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import type { ScenarioAssumptions, ScenarioBaseline, ScenarioMetrics, ScenarioRun } from "@/lib/types";
import { MetricRows } from "./metrics";

function Lever({
  id,
  label,
  value,
  base,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  base: string;
  min: number;
  max: number;
  step: number;
  unit: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="lever">
      <div className="lever-head">
        <label htmlFor={id}>{label}</label>
        <span className="lever-value" aria-live="polite">
          {unit(value)}
        </span>
      </div>
      <p className="lever-base">{base}</p>
      <input id={id} className="range" type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-valuetext={unit(value)} />
    </div>
  );
}

function Planner({ baseline }: { baseline: ScenarioBaseline }) {
  const params = useSearchParams();
  const runId = params.get("run");
  const saved = useApi<ScenarioRun>(runId ? `/scenarios/${runId}` : null);
  const b = baseline.assumptions;
  const [a, setA] = useState<ScenarioAssumptions>(b);
  const [run, setRun] = useState<ScenarioRun | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (saved.data) {
      setA(saved.data.assumptions);
      setRun(saved.data);
    }
  }, [saved.data]);

  const go = async () => {
    setPending(true);
    setError(null);
    try {
      setRun(await api.post<ScenarioRun>("/scenarios", a));
    } catch (e) {
      if (e instanceof ApiError && e.status !== 403) setError(e.detail);
    } finally {
      setPending(false);
    }
  };

  const result: ScenarioMetrics | null = run?.result ?? null;
  const stale = run && JSON.stringify(run.assumptions) !== JSON.stringify(a);

  return (
    <div className="grid-even" style={{ gridTemplateColumns: "minmax(0, 0.72fr) minmax(0, 1fr)" }}>
      <Card>
        <CardTitle>Assumptions</CardTitle>
        <Lever
          id="cov"
          label="Reminder coverage"
          value={Math.round(a.reminderCoverage * 100)}
          base={`Baseline ${Math.round(b.reminderCoverage * 100)}%`}
          min={0}
          max={100}
          step={5}
          unit={(v) => `${v}%`}
          onChange={(v) => setA({ ...a, reminderCoverage: v / 100 })}
        />
        <Lever
          id="len"
          label="Review appointment length"
          value={a.reviewMinutes}
          base={`Baseline ${b.reviewMinutes} min`}
          min={10}
          max={30}
          step={5}
          unit={(v) => `${v} min`}
          onChange={(v) => setA({ ...a, reviewMinutes: v })}
        />
        <Lever
          id="walk"
          label="Slots reserved for walk-ins"
          value={a.walkInSlots}
          base={`Baseline ${b.walkInSlots} per day`}
          min={0}
          max={10}
          step={1}
          unit={(v) => `${v}/day`}
          onChange={(v) => setA({ ...a, walkInSlots: v })}
        />
        <label className="check" style={{ margin: "16px 0 24px" }}>
          <input type="checkbox" checked={a.overbooking} onChange={(e) => setA({ ...a, overbooking: e.target.checked })} />
          <span>Simulate overbooking the two highest no-show hours</span>
        </label>
        {error ? (
          <p className="field-error" role="alert" style={{ marginBottom: 12 }}>
            {error}
          </p>
        ) : null}
        <button type="button" className="btn btn-primary btn-block" onClick={go} disabled={pending}>
          {pending ? "Running…" : "Run scenario"}
        </button>
        <button type="button" className="link-btn" style={{ marginTop: 12 }} onClick={() => setA(b)}>
          Reset to baseline
        </button>
      </Card>
      <div className="stack">
        <div className="callout callout-warn">
          <IconInfo size={17} />
          <p>
            <strong>These are estimates.</strong> Modelled from past attendance, not measured outcomes, and no guarantee of a clinical improvement.
          </p>
        </div>
        <Card flush>
          <div className="card-head">
            <h2 className="card-title">Scenario against baseline</h2>
            {run ? <span className="tag">Run #{run.number}</span> : null}
          </div>
          <MetricRows baseline={baseline.metrics} result={result} />
          <p className="card-foot" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
            {run
              ? `Saved ${fmtDateTimeYear(run.createdAt)} by ${run.createdByName ?? "you"}. Assumptions are stored with the result, so the comparison can be reproduced.${stale ? " The levers have changed since this run — run again to compare." : ""}`
              : `Baseline: ${baseline.periodLabel}, all clinics. Run the scenario to see the comparison; each run is saved with its assumptions.`}
          </p>
        </Card>
        <Card>
          <CardTitle>What this does not say</CardTitle>
          <p className="muted" style={{ margin: 0, lineHeight: 1.65 }}>
            Reminder coverage is modelled from attendance already recorded against reminded and unreminded appointments. It assumes the people you newly remind behave like the
            people you already remind — the assumption most worth arguing about before adopting the policy. Utilisation counts occupied minutes, so shorter reviews can serve more
            patients while utilisation falls.
          </p>
        </Card>
      </div>
    </div>
  );
}

export default function CapacityPage() {
  const user = useUser();
  const baseline = useApi<ScenarioBaseline>("/scenarios/baseline");
  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title="Capacity planning"
        sub="Test a policy against the last 12 months before it touches a real appointment"
        actions={
          <ButtonLink href="/capacity/scenarios" variant="white">
            Saved scenarios <IconArrowRight />
          </ButtonLink>
        }
      />
      <Loader state={baseline} label="Calculating the 12-month baseline…">
        {(b) => (
          <Suspense fallback={null}>
            <Planner baseline={b} />
          </Suspense>
        )}
      </Loader>
    </>
  );
}

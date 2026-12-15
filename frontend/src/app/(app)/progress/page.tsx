"use client";

/* Build progress: what the 70% milestone build contains, and what comes next (lib/milestone.ts). */
import { Card, Dark, PageHeader, Pill, Stat } from "@/components/ui";
import { API_OPERATIONS, MODULES, NEXT_STEPS, SCENARIOS, SCREENS_HERE, SCREENS_TOTAL, type ModuleState } from "@/lib/milestone";

const STATE: Record<ModuleState, { tone: "teal" | "amber" | "grey"; label: string }> = {
  in: { tone: "teal", label: "In this build" },
  part: { tone: "amber", label: "Part" },
  out: { tone: "grey", label: "Not in this build" },
};

const share = (here: number, total: number) => `${Math.round((here / total) * 100)}% of ${total}`;

export default function ProgressPage() {
  const working = SCENARIOS.filter((s) => s.here).length;
  return (
    <>
      <PageHeader eyebrow="ICT753 · Project 03" title="Build progress" sub="The 70% milestone build: what works now and what comes next" />
      <div className="stack">
        <div className="tiles-3">
          <Stat label="Screens" value={SCREENS_HERE} note={share(SCREENS_HERE, SCREENS_TOTAL)} />
          <Stat label="API operations" value={API_OPERATIONS[0]} note={share(...API_OPERATIONS)} />
          <Stat label="Acceptance scenarios" value={working} note={share(working, SCENARIOS.length)} />
        </div>
        <Card flush>
          <div className="card-head">
            <h2 className="card-title">Modules</h2>
          </div>
          <div className="table-wrap">
            <table className="table" style={{ minWidth: 720 }}>
              <thead>
                <tr>
                  <th scope="col">Module</th>
                  <th scope="col">Works now</th>
                  <th scope="col">Still to come</th>
                  <th scope="col" className="right">
                    Screens
                  </th>
                  <th scope="col" className="right">
                    State
                  </th>
                </tr>
              </thead>
              <tbody>
                {MODULES.map((m) => (
                  <tr key={m.name}>
                    <td style={{ fontWeight: 500 }}>{m.name}</td>
                    <td className="muted">{m.here ?? "—"}</td>
                    <td className="muted">{m.next ?? "—"}</td>
                    <td className="right mono nowrap">
                      {m.screens[0]} / {m.screens[1]}
                    </td>
                    <td className="right nowrap">
                      <Pill tone={STATE[m.state].tone}>{STATE[m.state].label}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <div className="grid-main">
          <Card flush>
            <div className="card-head">
              <div>
                <h2 className="card-title">Acceptance scenarios</h2>
                <p className="card-sub">The six tests in the Project 03 brief.</p>
              </div>
            </div>
            <div className="table-wrap">
              <table className="table">
                <tbody>
                  {SCENARIOS.map((s) => (
                    <tr key={s.n}>
                      <td className="mono muted" style={{ width: 44 }}>
                        {s.n}
                      </td>
                      <td>{s.text}</td>
                      <td className="right nowrap">{s.here ? <Pill tone="teal">Works now</Pill> : <Pill tone="grey">Not in this build</Pill>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Dark eyebrow="What comes next">
            <dl className="next-steps">
              {NEXT_STEPS.map((s) => (
                <div key={s.wp}>
                  <dt>
                    {s.weeks} · {s.wp}
                  </dt>
                  <dd>{s.text}</dd>
                </div>
              ))}
            </dl>
          </Dark>
        </div>
      </div>
    </>
  );
}

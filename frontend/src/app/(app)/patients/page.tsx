"use client";

/* Screen 06 · Patients. GET /patients?q=; GET /patients/{id}; POST /patients. */
import Link from "next/link";
import { useEffect, useState } from "react";
import { IconSearch } from "@/components/icons";
import { ButtonLink, Card, EmptyState, Loader, LoadingRows, PageHeader, StatusPill } from "@/components/ui";
import { api, qs } from "@/lib/api/client";
import { STATUS_LABEL, fmtDayMonth, fmtDayShort, fmtRange, fmtWhen } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import type { PatientDetail, PatientSearch } from "@/lib/types";

function Detail({ id }: { id: number }) {
  const state = useApi<PatientDetail>(`/patients/${id}`);
  if (!state.data) return <LoadingRows label="Loading the patient's appointments…" rows={3} />;
  const p = state.data;
  return (
    <>
      <div className="row-between" style={{ marginBottom: 16 }}>
        <h2 className="card-title mono" style={{ fontFamily: "var(--font-mono)", fontSize: 17 }}>
          {p.patientCode}
        </h2>
        <span className="muted" style={{ fontSize: 12 }}>
          Selected
        </span>
      </div>
      <p className="eyebrow" style={{ color: "var(--muted)", marginBottom: 8 }}>
        Upcoming
      </p>
      {p.upcoming.length ? (
        <div className="stack-sm">
          {p.upcoming.map((a) => (
            <Link key={a.id} href={`/appointments/${a.id}`} className="callout callout-field" style={{ color: "var(--ink)", alignItems: "center" }}>
              <div className="grow">
                <div style={{ fontWeight: 500 }}>
                  {fmtDayShort(a.startAt)}, {fmtRange(a.startAt, a.endAt)}
                </div>
                <div className="muted" style={{ fontSize: 12.5 }}>
                  {a.serviceName} · {a.providerCode}
                </div>
              </div>
              <StatusPill status={a.status} />
            </Link>
          ))}
        </div>
      ) : (
        <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
          Nothing booked at this clinic.
        </p>
      )}
      <p className="eyebrow" style={{ color: "var(--muted)", margin: "22px 0 4px" }}>
        Past appointments
      </p>
      {p.past.length ? (
        <dl className="kv">
          {p.past.slice(0, 5).map((a) => (
            <div className="kv-row" key={a.id}>
              <dt style={{ color: "var(--ink)" }}>
                <Link href={`/appointments/${a.id}`} style={{ color: "inherit" }}>
                  {fmtDayMonth(a.startAt)} · {a.serviceName}
                </Link>
              </dt>
              <dd className="muted">{STATUS_LABEL[a.status]}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
          No past appointments at this clinic.
        </p>
      )}
      <ButtonLink href={`/bookings/new?patient=${p.patientCode}`} className="btn-block" style={{ marginTop: 22 }}>
        Book for {p.patientCode}
      </ButtonLink>
    </>
  );
}

export default function PatientsPage() {
  const user = useUser();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);

  const state = useApi<PatientSearch>(`/patients${qs({ q: debounced })}`);
  const data = state.data;

  useEffect(() => {
    if (data?.matches.length && !data.matches.some((m) => m.patientId === selected)) setSelected(data.matches[0].patientId);
  }, [data, selected]);

  const create = async () => {
    setCreating(true);
    try {
      const res = await api.post<{ patientId: number; patientCode: string }>("/patients");
      setCreated(res.patientCode);
      setQuery(res.patientCode);
      setSelected(res.patientId);
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <PageHeader eyebrow={eyebrowFor(user)} title="Patients" sub="Fictional references only. No names, birth dates or contact details are stored." />
      <div className="grid-main">
        <Card flush>
          <div className="card-head">
            <h2 className="card-title">Find a patient</h2>
            <label className="sr-only" htmlFor="patient-search">
              Search by patient reference
            </label>
            <input id="patient-search" className="search mono" placeholder="PT-003" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
          </div>
          <Loader state={state} label="Searching…">
            {(d) =>
              d.matches.length === 0 ? (
                <EmptyState
                  icon={<IconSearch size={22} />}
                  title={`No patient matches ${d.query || "that reference"}`}
                  action={
                    <button type="button" className="btn btn-secondary btn-sm" onClick={create} disabled={creating}>
                      Add a fictional patient
                    </button>
                  }
                >
                  Check the reference, or add a new fictional patient.
                </EmptyState>
              ) : (
                <>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th scope="col">Reference</th>
                          <th scope="col">Next appointment</th>
                          <th scope="col">Service</th>
                          <th scope="col">Provider</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.matches.map((m) => (
                          <tr key={m.patientId} className={`row-link${selected === m.patientId ? " selected" : ""}`} onClick={() => setSelected(m.patientId)}>
                            <td>
                              <button
                                type="button"
                                className="link-btn mono"
                                style={{ color: "var(--ink)", fontWeight: 600 }}
                                onClick={() => setSelected(m.patientId)}
                                aria-pressed={selected === m.patientId}
                              >
                                {m.patientCode}
                              </button>
                            </td>
                            <td className="mono" style={{ color: m.next ? "var(--teal)" : "var(--muted)", fontFamily: m.next ? undefined : "var(--font-body)" }}>
                              {m.next ? fmtWhen(m.next.startAt) : "None booked"}
                            </td>
                            <td>{m.next?.serviceName ?? "—"}</td>
                            <td className="muted">{m.next?.providerCode ?? "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="card-foot">
                    {d.query ? `${d.matches.length} match${d.matches.length === 1 ? "" : "es"} for ${d.query}.` : "Patients seen today."} Only this clinic&apos;s appointments are
                    listed.
                  </p>
                </>
              )
            }
          </Loader>
        </Card>
        <div className="stack">
          <Card>{selected ? <Detail id={selected} /> : <p className="muted">Choose a patient to see their appointments.</p>}</Card>
          <Card>
            <h2 className="card-title">Add a fictional patient</h2>
            <p className="card-sub" style={{ marginBottom: 16 }}>
              The system issues the next free reference. Nothing else about the person is stored.
            </p>
            {created ? (
              <p className="callout callout-success" style={{ marginBottom: 12 }}>
                {created} was created.
              </p>
            ) : null}
            <div className="secret" style={{ userSelect: "auto", marginBottom: 12 }}>
              {data?.nextFreeCode ?? "PT-…"}{" "}
              <span className="muted" style={{ fontFamily: "var(--font-body)", fontSize: 12 }}>
                next free
              </span>
            </div>
            <button type="button" className="btn btn-secondary" onClick={create} disabled={creating}>
              {creating ? "Creating…" : "Create reference"}
            </button>
          </Card>
        </div>
      </div>
    </>
  );
}

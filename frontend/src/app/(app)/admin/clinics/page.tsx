"use client";

/* Screen 24 · Clinics and providers. GET, POST /clinics; GET, POST /providers. */
import { useState } from "react";
import { IconInfo } from "@/components/icons";
import { Callout, Card, CardTitle, Field, Loader, PageHeader, Pill, TableWrap } from "@/components/ui";
import { ApiError, api, qs } from "@/lib/api/client";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import type { ClinicView, ProviderView } from "@/lib/types";

const DAY_SETS: Record<string, { label: string; days: number[] }> = {
  weekdays: { label: "Monday to Friday", days: [1, 2, 3, 4, 5] },
  six: { label: "Monday to Saturday", days: [1, 2, 3, 4, 5, 6] },
};

function daysLabel(days: number[]): string {
  if (days.join() === "1,2,3,4,5") return "Mon–Fri";
  if (days.join() === "1,2,3,4,5,6") return "Mon–Sat";
  return days.map((d) => ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][d]).join(", ");
}

export default function ClinicsPage() {
  const user = useUser();
  const clinics = useApi<ClinicView[]>("/clinics");
  const [clinicId, setClinicId] = useState(1);
  const providers = useApi<ProviderView[]>(`/providers${qs({ clinic: clinicId })}`);
  const [name, setName] = useState("");
  const [days, setDays] = useState("weekdays");
  const [opens, setOpens] = useState("08:00");
  const [closes, setCloses] = useState("17:30");
  const [discipline, setDiscipline] = useState("General practice");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const createClinic = async () => {
    setError(null);
    if (!name.trim()) {
      setError("Enter the clinic's name.");
      return;
    }
    setPending(true);
    try {
      await api.post("/clinics", { name: name.trim(), openDays: DAY_SETS[days].days, opens, closes });
      setMessage(`${name.trim()} created. Its rosters, services and data scope start empty.`);
      setName("");
      clinics.reload();
    } catch (e) {
      if (e instanceof ApiError && e.status !== 403) setError(e.detail);
    } finally {
      setPending(false);
    }
  };

  const addProvider = async () => {
    try {
      const p = await api.post<ProviderView>("/providers", { clinicId, discipline });
      setMessage(`${p.code} added. Give them a weekly pattern in Rosters and link an account in Users and roles.`);
      providers.reload();
      clinics.reload();
    } catch (e) {
      if (e instanceof ApiError && e.status !== 403) setError(e.detail);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title="Clinics and providers"
        sub="Master data shared by every module"
        actions={
          <span className="row">
            <select className="select select-sm" aria-label="Discipline for the new provider" value={discipline} onChange={(e) => setDiscipline(e.target.value)}>
              <option>General practice</option>
              <option>Physiotherapy</option>
            </select>
            <button type="button" className="btn btn-primary" onClick={addProvider}>
              Add provider
            </button>
          </span>
        }
      />
      {message ? (
        <div className="mb-20">
          <Callout tone="success" role="status">
            {message}
          </Callout>
        </div>
      ) : null}
      <div className="grid-main">
        <div className="stack">
          <Card flush>
            <div className="card-head">
              <h2 className="card-title">Clinics</h2>
            </div>
            <Loader state={clinics} label="Loading clinics…">
              {(list) => (
                <>
                  <TableWrap label="Clinics">
                    <table className="table">
                      <thead>
                        <tr>
                          <th scope="col">Clinic</th>
                          <th scope="col">Opening hours</th>
                          <th scope="col" className="right">
                            Providers
                          </th>
                          <th scope="col" className="right">
                            Users
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((c) => (
                          <tr key={c.id} className={`row-link${c.id === clinicId ? " selected" : ""}`} onClick={() => setClinicId(c.id)}>
                            <td style={{ fontWeight: 500 }}>{c.name}</td>
                            <td className="mono muted" style={{ fontSize: 12.5 }}>
                              {daysLabel(c.openDays)} {c.opens}–{c.closes}
                            </td>
                            <td className="right muted">{c.providerCount}</td>
                            <td className="right mono">{c.userCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableWrap>
                  <p className="card-foot">Plus one administrator who works across all clinics.</p>
                </>
              )}
            </Loader>
          </Card>
          <Card flush>
            <div className="card-head">
              <h2 className="card-title">Providers</h2>
              <label className="row" style={{ fontSize: 13.5 }}>
                <span className="muted">Clinic</span>
                <select className="select select-sm" value={clinicId} onChange={(e) => setClinicId(Number(e.target.value))}>
                  {clinics.data?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <Loader state={providers} label="Loading providers…">
              {(list) =>
                list.length === 0 ? (
                  <p className="muted" style={{ padding: "0 26px 22px", margin: 0 }}>
                    No providers yet. Add one with Add provider.
                  </p>
                ) : (
                  <TableWrap label="Providers">
                    <table className="table">
                      <thead>
                        <tr>
                          <th scope="col">Provider</th>
                          <th scope="col">Discipline</th>
                          <th scope="col">Signs in as</th>
                          <th scope="col" className="right">
                            Status
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((p) => (
                          <tr key={p.id}>
                            <td style={{ fontWeight: 500 }}>{p.code}</td>
                            <td className="muted">{p.discipline}</td>
                            <td className={p.accountName ? undefined : "muted"}>{p.accountName ?? "No account"}</td>
                            <td className="right">{p.active ? <Pill tone="teal">Active</Pill> : <Pill tone="grey">Inactive</Pill>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableWrap>
                )
              }
            </Loader>
            <p className="card-foot">A provider without an account still has rosters and appointments. Linking an account in Users and roles lets that person see My sessions.</p>
          </Card>
        </div>
        <Card>
          <CardTitle>Add a clinic</CardTitle>
          <Field label="Clinic name" htmlFor="clinic-name" error={error}>
            <input id="clinic-name" className={`input${error ? " invalid" : ""}`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Erina Family Clinic" />
          </Field>
          <Field label="Open days" htmlFor="open-days">
            <select id="open-days" className="select" value={days} onChange={(e) => setDays(e.target.value)}>
              {Object.entries(DAY_SETS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </Field>
          <div className="form-row">
            <Field label="Opens" htmlFor="opens">
              <input id="opens" className="input mono" type="time" value={opens} onChange={(e) => setOpens(e.target.value)} />
            </Field>
            <Field label="Closes" htmlFor="closes">
              <input id="closes" className="input mono" type="time" value={closes} onChange={(e) => setCloses(e.target.value)} />
            </Field>
          </div>
          <Field label="Time zone" htmlFor="tz">
            <select id="tz" className="select" disabled>
              <option>Australia/Sydney</option>
            </select>
          </Field>
          <div className="callout callout-info" style={{ fontSize: 13.5 }}>
            <IconInfo size={16} />
            <p>A new clinic is configuration, not code. Its rosters, services and data scope start empty, and every record carries its clinic ID.</p>
          </div>
          <div className="actions">
            <button type="button" className="btn btn-primary btn-grow" onClick={createClinic} disabled={pending}>
              {pending ? "Creating…" : "Create clinic"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setName("");
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </Card>
      </div>
    </>
  );
}

"use client";

/* Screen 16 · Services and slot capacity. GET, POST, PATCH /services; PATCH /clinics/{id}/hours. */
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { IconInfo } from "@/components/icons";
import { Callout, Card, CardTitle, Field, Loader, PageHeader, Pill } from "@/components/ui";
import { ApiError, api, qs } from "@/lib/api/client";
import { fmtDayLong } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import { addDays, dayKey, isoWeekday, now } from "@/lib/time";
import type { ClinicView, ProviderView, ServiceView } from "@/lib/types";

const LENGTHS = [10, 15, 20, 25, 30, 40, 45, 60];

function nextMonday(): string {
  const d = addDays(now(), 1);
  return dayKey(addDays(d, (8 - isoWeekday(d)) % 7));
}

function ServiceForm({ service, clinicId, providers, onDone }: { service: ServiceView | null; clinicId: number; providers: ProviderView[]; onDone: (message: string) => void }) {
  const [name, setName] = useState(service?.name ?? "");
  const [minutes, setMinutes] = useState(service?.pending?.minutes ?? service?.minutes ?? 30);
  const [offeredBy, setOfferedBy] = useState<number[]>(service?.providerIds ?? []);
  const [from, setFrom] = useState(nextMonday());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  useEffect(() => {
    setName(service?.name ?? "");
    setMinutes(service?.pending?.minutes ?? service?.minutes ?? 30);
    setOfferedBy(service?.providerIds ?? []);
    setErrors({});
  }, [service]);

  const save = async () => {
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = "Give the service a name.";
    if (!offeredBy.length) next.providers = "At least one provider must offer the service.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setPending(true);
    try {
      if (service) {
        await api.patch(`/services/${service.id}`, { name: name.trim(), minutes, effectiveFrom: from, providerIds: offeredBy });
        onDone(
          minutes !== service.minutes ? `${name.trim()} changes to ${minutes} minutes from ${fmtDayLong(from)}. Existing bookings keep their length.` : `${name.trim()} saved.`,
        );
      } else {
        await api.post("/services", { clinicId, name: name.trim(), minutes, providerIds: offeredBy });
        onDone(`${name.trim()} added. It can be booked from today.`);
      }
    } catch (e) {
      if (e instanceof ApiError && e.status !== 403)
        setErrors({ [e.field === "minutes" ? "minutes" : e.field === "effectiveFrom" ? "from" : e.field === "providers" ? "providers" : "name"]: e.detail });
    } finally {
      setPending(false);
    }
  };

  return (
    <Card>
      <CardTitle>{service ? `Edit service: ${service.name}` : "Add service"}</CardTitle>
      <Field label="Name" htmlFor="svc-name" error={errors.name}>
        <input id="svc-name" className={`input${errors.name ? " invalid" : ""}`} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
      </Field>
      <Field label="Length" htmlFor="svc-len" error={errors.minutes}>
        <select id="svc-len" className="select" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
          {LENGTHS.map((m) => (
            <option key={m} value={m}>
              {m} minutes
            </option>
          ))}
        </select>
      </Field>
      <fieldset className="field" style={{ border: 0, padding: 0 }}>
        <legend className="field-label" style={{ marginBottom: 8 }}>
          Offered by
        </legend>
        <div className="form-row" style={{ gap: "8px 16px" }}>
          {providers.map((p) => (
            <label key={p.id} className="check">
              <input
                type="checkbox"
                checked={offeredBy.includes(p.id)}
                onChange={(e) => setOfferedBy((ids) => (e.target.checked ? [...ids, p.id] : ids.filter((x) => x !== p.id)))}
              />
              <span>{p.code}</span>
            </label>
          ))}
        </div>
        {errors.providers ? <p className="field-error">{errors.providers}</p> : null}
      </fieldset>
      {service ? (
        <Field label="Applies from" htmlFor="svc-from" error={errors.from} hint={fmtDayLong(from, true)}>
          <input id="svc-from" className="input" type="date" min={dayKey(addDays(now(), 1))} value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
      ) : null}
      <div className="callout callout-warn" style={{ fontSize: 13.5 }}>
        <IconInfo size={16} />
        <p>
          Appointments already booked keep their original length. Run the change in <Link href="/capacity">Capacity planning</Link> first to see its effect.
        </p>
      </div>
      <div className="actions">
        <button type="button" className="btn btn-primary btn-grow" onClick={save} disabled={pending}>
          {pending ? "Saving…" : service ? "Save change" : "Add service"}
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => onDone("")}>
          Cancel
        </button>
      </div>
    </Card>
  );
}

function HoursForm({ clinic, onSaved }: { clinic: ClinicView; onSaved: (m: string) => void }) {
  const [days, setDays] = useState(clinic.openDays.join(","));
  const [opens, setOpens] = useState(clinic.opens);
  const [closes, setCloses] = useState(clinic.closes);
  const [slots, setSlots] = useState(clinic.walkInSlots);
  const [holdStart, setHoldStart] = useState(clinic.walkInStart);
  const [holdEnd, setHoldEnd] = useState(clinic.walkInEnd);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const save = async () => {
    setPending(true);
    setError(null);
    try {
      await api.patch(`/clinics/${clinic.id}/hours`, { openDays: days.split(",").map(Number), opens, closes, walkInSlots: slots, walkInStart: holdStart, walkInEnd: holdEnd });
      onSaved("Clinic hours and reserved capacity saved. The change is in the audit log.");
    } catch (e) {
      if (e instanceof ApiError && e.status !== 403) setError(e.detail);
    } finally {
      setPending(false);
    }
  };

  return (
    <Card>
      <CardTitle>Clinic hours and reserved capacity</CardTitle>
      <div className="form-row">
        <Field label="Open days" htmlFor="days">
          <select id="days" className="select" value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="1,2,3,4,5">Monday to Friday</option>
            <option value="1,2,3,4,5,6">Monday to Saturday</option>
            <option value="1,2,3,4">Monday to Thursday</option>
          </select>
        </Field>
        <Field label="Opening hours" htmlFor="opens">
          <span className="row" style={{ flexWrap: "nowrap" }}>
            <input id="opens" className="input mono" type="time" value={opens} onChange={(e) => setOpens(e.target.value)} aria-label="Opens" />
            <input className="input mono" type="time" value={closes} onChange={(e) => setCloses(e.target.value)} aria-label="Closes" />
          </span>
        </Field>
        <Field label="Walk-in slots held each day" htmlFor="walkins">
          <input id="walkins" className="input" type="number" min={0} max={20} value={slots} onChange={(e) => setSlots(Number(e.target.value))} />
        </Field>
        <Field label="Held between" htmlFor="hold">
          <span className="row" style={{ flexWrap: "nowrap" }}>
            <input id="hold" className="input mono" type="time" value={holdStart} onChange={(e) => setHoldStart(e.target.value)} aria-label="Hold starts" />
            <input className="input mono" type="time" value={holdEnd} onChange={(e) => setHoldEnd(e.target.value)} aria-label="Hold ends" />
          </span>
        </Field>
      </div>
      {error ? (
        <p className="field-error" role="alert" style={{ marginBottom: 12 }}>
          {error}
        </p>
      ) : null}
      <p className="muted" style={{ fontSize: 12.5, margin: "0 0 16px" }}>
        Held slots show on the calendar and cannot be booked ahead. Overbooking is never applied to live bookings; test it in <Link href="/capacity">Capacity planning</Link>.
      </p>
      <button type="button" className="btn btn-secondary btn-sm" onClick={save} disabled={pending}>
        {pending ? "Saving…" : "Save hours"}
      </button>
    </Card>
  );
}

export default function ServicesPage() {
  const user = useUser();
  const clinics = useApi<ClinicView[]>("/clinics");
  const [clinicId, setClinicId] = useState<number | null>(user.clinicId);
  const services = useApi<ServiceView[]>(clinicId ? `/services${qs({ clinic: clinicId })}` : null);
  const providers = useApi<ProviderView[]>(clinicId ? `/providers${qs({ clinic: clinicId })}` : null);
  const [selected, setSelected] = useState<number | "new" | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!clinicId && clinics.data?.length) setClinicId(clinics.data[0].id);
  }, [clinics.data, clinicId]);
  useEffect(() => {
    if (selected === null && services.data?.length) setSelected(services.data.find((s) => s.name === "Review")?.id ?? services.data[0].id);
  }, [services.data, selected]);

  const clinic = clinics.data?.find((c) => c.id === clinicId);
  const service = useMemo(() => (typeof selected === "number" ? (services.data?.find((s) => s.id === selected) ?? null) : null), [services.data, selected]);
  const clinicProviders = (providers.data ?? []).filter((p) => p.active);

  const done = (m: string) => {
    if (m) setMessage(m);
    services.reload();
    clinics.reload();
    if (selected === "new") setSelected(null);
  };

  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title="Services and slot capacity"
        sub={clinic ? `${clinic.name} · changes apply to new bookings only` : "Loading…"}
        actions={
          <>
            {user.role === "administrator" && clinics.data ? (
              <select
                className="select select-sm"
                aria-label="Clinic"
                value={clinicId ?? ""}
                onChange={(e) => {
                  setClinicId(Number(e.target.value));
                  setSelected(null);
                }}
              >
                {clinics.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : null}
            <button type="button" className="btn btn-primary" onClick={() => setSelected("new")}>
              Add service
            </button>
          </>
        }
      />
      {message ? (
        <div className="mb-20">
          <Callout tone="success" role="status">
            {message}
          </Callout>
        </div>
      ) : null}
      <Loader state={services} label="Loading services…">
        {(list) => (
          <div className="grid-main">
            <div className="stack">
              <Card flush>
                <div className="card-head">
                  <h2 className="card-title">Services</h2>
                </div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">Service</th>
                        <th scope="col" className="right">
                          Length
                        </th>
                        <th scope="col">Offered by</th>
                        <th scope="col" className="right">
                          Status
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((s) => (
                        <tr key={s.id} className={`row-link${selected === s.id ? " selected" : ""}`} onClick={() => setSelected(s.id)}>
                          <td>
                            <button type="button" className="link-btn" style={{ color: "var(--ink)", fontSize: 14, fontWeight: 500 }} onClick={() => setSelected(s.id)}>
                              {s.name}
                            </button>
                            {s.pending ? (
                              <span className="table-sub">
                                {s.pending.minutes} min from {fmtDayLong(s.pending.from)}
                              </span>
                            ) : null}
                          </td>
                          <td className="right mono">{s.minutes} min</td>
                          <td className="muted">
                            {s.providerCodes.length ? `Provider${s.providerCodes.length > 1 ? "s" : ""} ${s.providerCodes.map((c) => c.replace("Provider ", "")).join(", ")}` : "—"}
                          </td>
                          <td className="right">{s.active ? <Pill tone="teal">Active</Pill> : <Pill tone="grey">Inactive</Pill>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
              {clinic ? <HoursForm key={`${clinic.id}-${clinic.opens}-${clinic.walkInSlots}`} clinic={clinic} onSaved={done} /> : null}
            </div>
            {selected === "new" ? (
              <ServiceForm service={null} clinicId={clinicId!} providers={clinicProviders} onDone={done} />
            ) : service ? (
              <ServiceForm
                service={service}
                clinicId={clinicId!}
                providers={clinicProviders}
                onDone={(m) => {
                  done(m);
                }}
              />
            ) : (
              <Card>
                <p className="muted" style={{ margin: 0 }}>
                  Choose a service to edit it.
                </p>
              </Card>
            )}
          </div>
        )}
      </Loader>
    </>
  );
}

"use client";

/*
 * Screens 03 and 04 · New booking, and Booking rejected (409).
 * GET /slots?service&provider&date; POST /appointments -> 201 or 409.
 */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { DateField, SlotPicker, dateProblem, slotLabel } from "@/components/booking";
import { IconAlert } from "@/components/icons";
import { Card, CardTitle, Dark, Field, KV, PageHeader } from "@/components/ui";
import { ApiError, api } from "@/lib/api/client";
import { CHANNEL_LABEL, fmtTime } from "@/lib/format";
import { rememberBooking } from "@/lib/flash";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import { HOUR, dayKey, now } from "@/lib/time";
import type { BookingResult, PolicySettings, ProviderView, ServiceView } from "@/lib/types";

const CODE = /^PT-\d{5}$/;

interface Conflict {
  providerCode: string;
  startAt: string;
  endAt: string;
  detail: string;
  slot: string;
}

function BookingForm() {
  const user = useUser();
  const router = useRouter();
  const params = useSearchParams();
  const services = useApi<ServiceView[]>("/services");
  const providers = useApi<ProviderView[]>("/providers");
  const settings = useApi<PolicySettings>("/settings");
  const weeks = settings.data?.bookingWindowWeeks ?? 12;

  const [patient, setPatient] = useState(params.get("patient") ?? "");
  const [serviceId, setServiceId] = useState<number | null>(params.get("service") ? Number(params.get("service")) : null);
  const [providerId, setProviderId] = useState<number | null>(params.get("provider") ? Number(params.get("provider")) : null);
  const [date, setDate] = useState(dayKey(now()));
  const [slot, setSlot] = useState<string | null>(null);
  const [remind, setRemind] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const followUpId = params.get("followUp");

  const activeServices = useMemo(() => (services.data ?? []).filter((s) => s.active), [services.data]);
  const service = activeServices.find((s) => s.id === serviceId) ?? null;
  const offering = useMemo(() => (providers.data ?? []).filter((p) => p.active && (!service || service.providerIds.includes(p.id))), [providers.data, service]);
  const provider = offering.find((p) => p.id === providerId) ?? null;

  useEffect(() => {
    if (!serviceId && activeServices.length) setServiceId(activeServices[0].id);
  }, [activeServices, serviceId]);
  useEffect(() => {
    if (offering.length && !offering.some((p) => p.id === providerId)) setProviderId(offering[0].id);
  }, [offering, providerId]);

  const selectSlot = useCallback((s: string | null) => {
    setSlot(s);
    if (s) setErrors((e) => ({ ...e, slot: "" }));
  }, []);

  const minutes = service?.minutes ?? 0;
  const underReminderWindow = slot ? new Date(slot).getTime() - now().getTime() < (settings.data?.reminderHours ?? 48) * HOUR : false;
  const channel = CHANNEL_LABEL[settings.data?.reminderChannel ?? "sms"];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    const code = patient.trim().toUpperCase();
    if (!CODE.test(code)) next.patient = "Enter a patient reference such as PT-00142, or find or add one.";
    const dp = dateProblem(date, weeks);
    if (dp) next.date = dp;
    if (!slot) next.slot = "Choose a slot before you confirm.";
    setErrors(next);
    if (Object.values(next).some(Boolean) || !service || !provider || !slot) return;

    setPending(true);
    try {
      const res = await api.post<BookingResult>("/appointments", {
        patientCode: code,
        serviceId: service.id,
        providerId: provider.id,
        startAt: slot,
        queueReminder: remind,
        followUpId: followUpId ? Number(followUpId) : undefined,
      });
      rememberBooking(res.appointment.id, res);
      router.push(`/appointments/${res.appointment.id}/confirmed`);
    } catch (err) {
      setPending(false);
      if (!(err instanceof ApiError)) return;
      if (err.status === 409) {
        const c = (err.body.conflict ?? {}) as { providerCode?: string; startAt?: string; endAt?: string };
        setConflict({ providerCode: c.providerCode ?? provider.code, startAt: c.startAt ?? slot, endAt: c.endAt ?? slot, detail: err.detail, slot });
        setSlot(null);
        setRefresh((r) => r + 1);
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else if (err.status === 422) {
        setErrors({ [err.field === "patient" ? "patient" : err.field === "date" ? "date" : "slot"]: err.detail });
      }
    }
  };

  const rejected = Boolean(conflict);

  return (
    <>
      <PageHeader eyebrow={eyebrowFor(user)} title={rejected ? "Booking rejected" : "New appointment"} sub="All patient references are fictional" />
      <div className="grid-main">
        <Card>
          <form onSubmit={submit} noValidate>
            {conflict ? (
              <div className="callout callout-error mb-20" role="alert" style={{ marginBottom: 24 }}>
                <IconAlert size={17} />
                <div>
                  <p className="callout-title">That slot is no longer free</p>
                  <p>
                    {conflict.providerCode} already has an appointment from {fmtTime(conflict.startAt)} to {fmtTime(conflict.endAt)}. Nothing was saved. Pick another slot, or
                    another provider.
                  </p>
                </div>
              </div>
            ) : null}
            {followUpId ? (
              <p className="callout callout-info mb-20" style={{ marginBottom: 20 }}>
                Rebooking from the follow-up list. The item closes when this booking is saved.
              </p>
            ) : null}

            <Field label="Patient reference" htmlFor="patient" error={errors.patient} extra={<Link href="/patients">Find or add patient</Link>}>
              <input
                id="patient"
                className={`input mono${errors.patient ? " invalid" : ""}`}
                value={patient}
                placeholder="PT-00142"
                onChange={(e) => {
                  setPatient(e.target.value);
                  if (errors.patient) setErrors((x) => ({ ...x, patient: "" }));
                }}
                aria-invalid={Boolean(errors.patient)}
                aria-describedby={errors.patient ? "patient-error" : undefined}
              />
            </Field>
            <Field label="Service" htmlFor="service">
              <select
                id="service"
                className="select"
                value={serviceId ?? ""}
                onChange={(e) => {
                  setServiceId(Number(e.target.value));
                  setSlot(null);
                }}
              >
                {activeServices.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} — {s.minutes} min
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Provider" htmlFor="provider">
              <select
                id="provider"
                className="select"
                value={providerId ?? ""}
                onChange={(e) => {
                  setProviderId(Number(e.target.value));
                  setSlot(null);
                }}
              >
                {offering.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.discipline}
                  </option>
                ))}
              </select>
            </Field>
            <DateField
              id="date"
              label="Date"
              value={date}
              weeks={weeks}
              error={errors.date}
              onChange={(v) => {
                setDate(v);
                setSlot(null);
                setErrors((x) => ({ ...x, date: "" }));
              }}
            />
            <SlotPicker
              serviceId={serviceId}
              providerId={providerId}
              date={date}
              selected={slot}
              onSelect={selectSlot}
              refreshKey={refresh}
              weeks={weeks}
              error={errors.slot || null}
              note={
                conflict && dayKey(new Date(conflict.slot)) === date ? `${fmtTime(conflict.slot)} now shows as taken — the list refreshed when the booking was rejected.` : null
              }
            />
            <div className="actions">
              <button type="submit" className="btn btn-primary btn-grow" disabled={pending}>
                {pending ? "Booking…" : "Confirm booking"}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => router.back()}>
                Cancel
              </button>
            </div>
          </form>
        </Card>

        <div className="stack">
          {rejected ? (
            <>
              <Dark eyebrow="Scenario 1" tone="red" code={`HTTP 409 Conflict\n${conflict!.detail}`}>
                <p>A receptionist books an available slot, then attempts a duplicate. The second transaction is rejected without corrupting data.</p>
              </Dark>
              <Card>
                <CardTitle>Why it cannot slip through</CardTitle>
                <p className="muted" style={{ margin: 0, lineHeight: 1.6 }}>
                  The rule is an exclusion constraint in the database, not form validation. Two simultaneous requests cannot both succeed, and the rejected one writes nothing.
                </p>
              </Card>
            </>
          ) : (
            <>
              <Card>
                <CardTitle>Summary</CardTitle>
                <KV
                  rows={[
                    [
                      "Patient",
                      <span key="p" className="mono">
                        {CODE.test(patient.trim().toUpperCase()) ? patient.trim().toUpperCase() : "—"}
                      </span>,
                    ],
                    ["Service", service?.name ?? "—"],
                    ["Provider", provider?.code ?? "—"],
                    ["Time", slotLabel(slot, minutes)],
                  ]}
                />
              </Card>
              <Card>
                <CardTitle>Reminder</CardTitle>
                <label className="check">
                  <input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} />
                  <span>
                    Queue an {channel} reminder {settings.data?.reminderHours ?? 48} hours ahead
                  </span>
                </label>
                <p className="muted" style={{ fontSize: 12.5, margin: "10px 0 0" }}>
                  {remind && underReminderWindow
                    ? `This slot is under ${settings.data?.reminderHours ?? 48} hours away, so the reminder will be skipped and logged.`
                    : "Simulated only — no message reaches a real person."}
                </p>
              </Card>
            </>
          )}
        </div>
      </div>
    </>
  );
}

export default function NewBookingPage() {
  return (
    <Suspense fallback={null}>
      <BookingForm />
    </Suspense>
  );
}

"use client";

/* Screen 08 · Reschedule. GET /slots; POST /appointments/{id}/reschedule -> 201 or 409. */
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { DateField, SlotPicker, dateProblem, slotLabel } from "@/components/booking";
import { IconAlert } from "@/components/icons";
import { ButtonLink, Card, CardTitle, Dark, Field, KV, Loader, PageHeader } from "@/components/ui";
import { ApiError, api } from "@/lib/api/client";
import { CHANNEL_LABEL, fmtDayLong, fmtDayShort, fmtRange, fmtTime } from "@/lib/format";
import { setFlash } from "@/lib/flash";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import { HOUR, dayKey, now } from "@/lib/time";
import type { AppointmentView, PolicySettings, ProviderView } from "@/lib/types";

function RescheduleForm({ a }: { a: AppointmentView }) {
  const router = useRouter();
  const providers = useApi<ProviderView[]>("/providers");
  const settings = useApi<PolicySettings>("/settings");
  const weeks = settings.data?.bookingWindowWeeks ?? 12;
  const [providerId, setProviderId] = useState(a.providerId);
  const [date, setDate] = useState(dayKey(new Date(a.startAt)));
  const [slot, setSlot] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const offering = useMemo(() => (providers.data ?? []).filter((p) => p.active && p.offers.includes(a.serviceId)), [providers.data, a.serviceId]);
  const provider = offering.find((p) => p.id === providerId);
  const select = useCallback((s: string | null) => {
    setSlot(s);
    if (s) setSlotError(null);
  }, []);
  useEffect(() => setSlot(null), [providerId, date]);

  const reminderHours = settings.data?.reminderHours ?? 48;
  const ch = a.reminder ? CHANNEL_LABEL[a.reminder.channel] : CHANNEL_LABEL[settings.data?.reminderChannel ?? "sms"];
  const newSend = slot ? new Date(new Date(slot).getTime() - reminderHours * HOUR) : null;
  const reminderLine = !slot
    ? "Moves with the appointment"
    : newSend && newSend.getTime() > now().getTime()
      ? `${ch} moves to ${fmtDayShort(newSend)}, ${fmtTime(newSend)}`
      : `Skipped — under ${reminderHours} hours away`;

  const submit = async () => {
    setError(null);
    if (dateProblem(date, weeks)) return;
    if (!slot) {
      setSlotError("Choose a slot before you confirm.");
      return;
    }
    setPending(true);
    try {
      const res = await api.post<AppointmentView>(`/appointments/${a.id}/reschedule`, { providerId, startAt: slot });
      setFlash(`${res.patientCode} moved to ${fmtDayShort(res.startAt)}, ${fmtTime(res.startAt)}.`);
      router.push(`/appointments/${a.id}`);
    } catch (err) {
      setPending(false);
      if (err instanceof ApiError && err.status === 409) {
        setError(`${provider?.code ?? "The provider"} already has an appointment at that time. Nothing changed — pick again.`);
        setSlot(null);
        setRefresh((r) => r + 1);
      } else if (err instanceof ApiError) {
        setSlotError(err.detail);
      }
    }
  };

  return (
    <div className="grid-main">
      <Card>
        {error ? (
          <div className="callout callout-error" role="alert" style={{ marginBottom: 20 }}>
            <IconAlert size={17} />
            <div>
              <p className="callout-title">That slot is no longer free</p>
              <p>{error}</p>
            </div>
          </div>
        ) : null}
        <div className="callout callout-field" style={{ display: "block", marginBottom: 22 }}>
          <p className="eyebrow" style={{ color: "var(--muted)", margin: "0 0 4px" }}>
            Current time
          </p>
          <p style={{ color: "var(--ink)", fontWeight: 500, fontSize: 15 }}>
            {fmtDayShort(a.startAt)} · {fmtRange(a.startAt, a.endAt)} · {a.providerCode}
          </p>
          <p style={{ fontSize: 12.5, marginTop: 6 }}>Kept until you confirm a new time</p>
        </div>
        <Field label="Service" htmlFor="service">
          <select id="service" className="select" disabled value="x">
            <option value="x">
              {a.serviceName} — {a.durationMinutes} min (unchanged)
            </option>
          </select>
        </Field>
        <Field label="Provider" htmlFor="provider">
          <select id="provider" className="select" value={providerId} onChange={(e) => setProviderId(Number(e.target.value))}>
            {offering.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.discipline}
              </option>
            ))}
          </select>
        </Field>
        <DateField id="date" label="New date" value={date} onChange={setDate} weeks={weeks} />
        <SlotPicker
          serviceId={a.serviceId}
          providerId={providerId}
          date={date}
          exclude={a.id}
          selected={slot}
          onSelect={select}
          refreshKey={refresh}
          weeks={weeks}
          error={slotError}
        />
        <div className="actions">
          <button type="button" className="btn btn-primary btn-grow" onClick={submit} disabled={pending}>
            {pending ? "Saving…" : "Confirm new time"}
          </button>
          <ButtonLink href={`/appointments/${a.id}`} variant="secondary">
            Keep current time
          </ButtonLink>
        </div>
      </Card>
      <div className="stack">
        <Card>
          <CardTitle>The change</CardTitle>
          <KV
            rows={[
              ["From", `${fmtDayShort(a.startAt)}, ${fmtRange(a.startAt, a.endAt)}`],
              ["To", slot ? `${fmtDayShort(slot)}, ${slotLabel(slot, a.durationMinutes)}` : "Choose a slot"],
              ["Provider", providerId === a.providerId ? `${a.providerCode}, unchanged` : `${a.providerCode} → ${provider?.code ?? ""}`],
              ["Reminder", reminderLine],
            ]}
          />
        </Card>
        <Dark eyebrow="One transaction">
          <p>
            The new slot is taken and the old one released together. If someone books the new slot first, nothing changes and you pick again. It is the same database check as a new
            booking.
          </p>
        </Dark>
      </div>
    </div>
  );
}

export default function ReschedulePage() {
  const { id } = useParams<{ id: string }>();
  const user = useUser();
  const state = useApi<AppointmentView>(`/appointments/${id}`);
  const a = state.data;
  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title={a ? `Reschedule ${a.patientCode}` : "Reschedule"}
        sub={a ? `${a.serviceName} · ${a.providerCode} · now ${fmtDayLong(a.startAt, true)}, ${fmtTime(a.startAt)}` : undefined}
      />
      <Loader state={state} label="Loading the appointment…">
        {(appt) =>
          appt.status === "booked" && new Date(appt.startAt).getTime() > now().getTime() ? (
            <RescheduleForm a={appt} />
          ) : (
            <Card>
              <p style={{ margin: 0 }}>Only a booked appointment that has not started can be rescheduled.</p>
              <div className="actions">
                <ButtonLink href={`/appointments/${appt.id}`} variant="secondary">
                  Back to the appointment
                </ButtonLink>
              </div>
            </Card>
          )
        }
      </Loader>
    </>
  );
}

"use client";

/**
 * Slot picking shared by New booking and Reschedule. The slot list is loaded
 * once and is not refreshed live on purpose: like any real booking screen it
 * can go stale, which is exactly when the server's 409 matters.
 */
import { useEffect } from "react";
import type { SlotsResponse } from "@/lib/types";
import { fmtDateLong, fmtDayLong, fmtTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { DAY, addDays, dayKey, fromDayKey, now } from "@/lib/time";
import { qs } from "@/lib/api/client";
import { Field, SlotGrid } from "./ui";

export function windowEnd(weeks: number): Date {
  return addDays(now(), weeks * 7);
}

export function dateProblem(date: string, weeks: number): string | null {
  if (!date) return "Choose a date.";
  if (date < dayKey(now())) return "That date has passed. Choose today or a later date.";
  const end = windowEnd(weeks);
  if (fromDayKey(date).getTime() > end.getTime()) return `That date is past the ${weeks}-week booking window. Choose a date before ${fmtDateLong(new Date(end.getTime() + DAY))}.`;
  return null;
}

export function DateField({
  id,
  label,
  value,
  onChange,
  weeks,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  weeks: number;
  error?: string | null;
}) {
  const problem = error ?? dateProblem(value, weeks);
  return (
    <Field label={label} htmlFor={id} error={value ? problem : error} hint={value && !problem ? fmtDayLong(value, true) : undefined}>
      <input
        id={id}
        className={`input${value && problem ? " invalid" : ""}`}
        type="date"
        value={value}
        min={dayKey(now())}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(value && problem)}
        aria-describedby={value && problem ? `${id}-error` : undefined}
      />
    </Field>
  );
}

export function SlotPicker({
  serviceId,
  providerId,
  date,
  exclude,
  selected,
  onSelect,
  refreshKey,
  note,
  error,
  weeks,
}: {
  serviceId: number | null;
  providerId: number | null;
  date: string;
  exclude?: number;
  selected: string | null;
  onSelect: (startAt: string | null) => void;
  refreshKey: number;
  note?: string | null;
  error?: string | null;
  weeks: number;
}) {
  const ready = serviceId && providerId && date && !dateProblem(date, weeks);
  const path = ready ? `/slots${qs({ service: serviceId, provider: providerId, date, exclude, r: refreshKey })}` : null;
  const state = useApi<SlotsResponse>(path);
  const slots = state.data?.slots ?? [];

  useEffect(() => {
    if (selected && state.data && !state.data.slots.some((s) => s.startAt === selected && s.available)) onSelect(null);
  }, [state.data, selected, onSelect]);

  let body;
  if (!ready) body = <div className="slots-empty">Choose a service, provider and date to see free slots.</div>;
  else if (state.loading && !state.data) body = <div className="slots-empty">Loading free slots…</div>;
  else if (state.error) body = <div className="slots-empty">The slots could not load. {state.error.detail}</div>;
  else if (state.data && !state.data.rostered) body = <div className="slots-empty">The provider is not rostered on {fmtDayLong(date)}. Choose another day or provider.</div>;
  else if (!slots.length) body = <div className="slots-empty">No slots are left on this day. Choose another day or provider.</div>;
  else body = <SlotGrid slots={slots} selected={selected} onSelect={(s) => onSelect(s)} />;

  return (
    <div className="field">
      <span className="field-label" id="slots-label">
        Available slots
      </span>
      <div className={error ? "slots-empty invalid" : undefined} style={error ? { padding: 10 } : undefined}>
        {body}
      </div>
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : (
        <p className="slots-note">{note ?? "Greyed slots are taken or fall outside the provider's roster."}</p>
      )}
    </div>
  );
}

export function slotLabel(startAt: string | null, durationMinutes: number): string {
  if (!startAt) return "—";
  const end = new Date(new Date(startAt).getTime() + durationMinutes * 60_000);
  return `${fmtTime(startAt)} – ${fmtTime(end)}`;
}

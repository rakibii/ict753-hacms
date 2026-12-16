"use client";

/* Screen 05 · Booking confirmed (201). GET /appointments/{id}. */
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { IconCheck, IconCheckCircle, IconInfo } from "@/components/icons";
import { ButtonLink, Card, CardTitle, Dark, KV, Loader, PageHeader, StatusPill } from "@/components/ui";
import { CHANNEL_LABEL, fmtDateTimeYear, fmtDayLong, fmtDayShort, fmtLeadTime, fmtRange, fmtTime } from "@/lib/format";
import { recallBooking } from "@/lib/flash";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import type { AppointmentView, BookingResult } from "@/lib/types";

export default function ConfirmedPage() {
  const { id } = useParams<{ id: string }>();
  const user = useUser();
  const state = useApi<AppointmentView>(`/appointments/${id}`);
  const [result, setResult] = useState<BookingResult | null>(null);
  useEffect(() => setResult(recallBooking<BookingResult>(Number(id))), [id]);

  return (
    <>
      <PageHeader eyebrow={eyebrowFor(user)} title="Booking confirmed" sub="All patient references are fictional" />
      <Loader state={state} label="Loading the booking…">
        {(a) => {
          const reminder = result?.reminder ?? (a.reminder ? { status: a.reminder.status, sendAt: a.reminder.sendAt, reason: null } : null);
          const writes = result?.writes ?? [
            { label: "Appointment saved", detail: `appointments #${a.id} · status booked` },
            { label: "Status history appended", detail: `booked · ${fmtDayShort(a.bookedAt).slice(4)} ${fmtTime(a.bookedAt)} · ${a.bookedByName}` },
            { label: "Audit entry written", detail: "appointment:create · allowed" },
          ];
          const channel = a.reminder ? CHANNEL_LABEL[a.reminder.channel] : "SMS";
          return (
            <div className="grid-main">
              <Card>
                <div className="callout callout-success" style={{ marginBottom: 22 }}>
                  <IconCheckCircle size={17} />
                  <div>
                    <p className="callout-title">{a.patientCode} is booked</p>
                    <p>
                      {a.serviceName} with {a.providerCode}, {fmtDayLong(a.startAt, true)}, {fmtRange(a.startAt, a.endAt)}.
                    </p>
                  </div>
                </div>
                <KV
                  rows={[
                    [
                      "Appointment",
                      <span key="i" className="mono">
                        #{a.id}
                      </span>,
                    ],
                    ["Status", <StatusPill key="s" status={a.status} />],
                    ["Booked at", `${fmtDateTimeYear(a.bookedAt)} · ${a.bookedByName}`],
                    ["Lead time", fmtLeadTime(a.bookedAt, a.startAt)],
                  ]}
                />
                <div style={{ marginTop: 22 }}>
                  {reminder?.status === "queued" ? (
                    <div className="callout callout-info">
                      <IconInfo size={17} />
                      <p>
                        An {channel} reminder is queued for {fmtDayShort(reminder.sendAt!)}, {fmtTime(reminder.sendAt!)}. It is simulated — no message reaches a real person.
                      </p>
                    </div>
                  ) : (
                    <div className="callout callout-warn">
                      <IconInfo size={17} />
                      <p>
                        {reminder?.reason === "Not requested at booking"
                          ? "No reminder was queued, because none was requested at booking."
                          : "No reminder was queued, because the appointment is less than 48 hours away. The skipped reminder is still logged, so reminder coverage stays accurate."}
                      </p>
                    </div>
                  )}
                </div>
                <div className="actions">
                  <ButtonLink href="/bookings/new" className="btn-grow">
                    Book another
                  </ButtonLink>
                  <ButtonLink href={`/appointments/${a.id}`} variant="secondary">
                    View appointment
                  </ButtonLink>
                  <ButtonLink href={user.role === "provider" ? "/my-sessions" : "/dashboard"} variant="secondary">
                    Back to dashboard
                  </ButtonLink>
                </div>
              </Card>
              <div className="stack">
                <Dark eyebrow="Scenario 1 · First request" code={`HTTP 201 Created\nLocation: ${result?.location ?? `/appointments/${a.id}`}`}>
                  <p>The slot was still free, so this transaction committed and keeps it. A second attempt at the same provider and time is rejected.</p>
                </Dark>
                <Card>
                  <CardTitle sub="One transaction. If any part fails, none of it is saved.">Written together</CardTitle>
                  <ul className="ticks">
                    {writes.map((w) => (
                      <li key={w.label}>
                        <IconCheck size={14} />
                        <div>
                          <div className="tick-title">{w.label}</div>
                          <div className="tick-meta">{w.detail}</div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </Card>
              </div>
            </div>
          );
        }}
      </Loader>
    </>
  );
}

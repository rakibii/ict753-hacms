"use client";

/* Screen 13 · Calendar. GET /calendar?week=&provider=. */
import Link from "next/link";
import { useState } from "react";
import { IconArrowLeft, IconArrowRight } from "@/components/icons";
import { Card, Loader, PageHeader } from "@/components/ui";
import { qs } from "@/lib/api/client";
import { fmtDateLong, fmtDayMonth } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import { addDaysKey, dayKey, fromDayKey, hmToMinutes, now, pad2, startOfWeekKey } from "@/lib/time";
import type { CalendarWeek } from "@/lib/types";

const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function CalendarPage() {
  const user = useUser();
  const [week, setWeek] = useState(startOfWeekKey(dayKey(now())));
  const [provider, setProvider] = useState<string>("");
  const state = useApi<CalendarWeek>(`/calendar${qs({ week, provider: provider || null })}`, { live: true });
  const d = state.data;
  const today = dayKey(now());

  const weekLabel = d ? `Week of ${fromDayKey(d.days[0].date).getDate()} – ${fmtDateLong(d.days[d.days.length - 1].date)}` : "Week view";

  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title="Calendar"
        sub={d ? `${weekLabel} · ${d.clinicName}` : "Loading…"}
        actions={
          <>
            {user.role !== "provider" && d ? (
              <select className="select select-sm" aria-label="Provider" value={provider || String(d.providerId ?? "all")} onChange={(e) => setProvider(e.target.value)}>
                <option value="all">All providers</option>
                {d.providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code}
                  </option>
                ))}
              </select>
            ) : null}
            <button type="button" className="btn btn-white btn-sm" aria-label="Previous week" onClick={() => setWeek(addDaysKey(week, -7))}>
              <IconArrowLeft />
            </button>
            <button type="button" className="btn btn-white btn-sm" onClick={() => setWeek(startOfWeekKey(today))}>
              This week
            </button>
            <button type="button" className="btn btn-white btn-sm" aria-label="Next week" onClick={() => setWeek(addDaysKey(week, 7))}>
              <IconArrowRight />
            </button>
          </>
        }
      />
      <Loader state={state} label="Loading the week…">
        {(w) => {
          const cols = `72px repeat(${w.days.length}, minmax(120px, 1fr))`;
          const blocksAt = (day: string, hour: number) => w.blocks.filter((b) => b.day === day && new Date(b.startAt).getHours() === hour);
          const reservedAt = (day: string, hour: number) => w.reserved.find((r) => r.day === day && Math.floor(hmToMinutes(r.start) / 60) === hour);
          const leaveAt = (day: string, hour: number) => w.leave.find((l) => l.day === day && Math.floor(hmToMinutes(l.start) / 60) === hour);
          const many = w.providerId == null;
          return (
            <Card flush>
              <div className="table-wrap">
                <div className="cal" style={{ gridTemplateColumns: cols, minWidth: 72 + w.days.length * 120 }} role="table" aria-label="Appointments by day and hour">
                  <div style={{ display: "contents" }} role="row">
                    <div className="cal-head" role="columnheader">
                      <span className="sr-only">Hour</span>
                    </div>
                    {w.days.map((day, i) => (
                      <div className="cal-head" key={day.date} role="columnheader">
                        <div className={`cal-day${day.date === today ? " today" : ""}`}>
                          {DAY_SHORT[i]} {fromDayKey(day.date).getDate()}
                        </div>
                        <div className="cal-count">{day.open ? `${day.booked}/${day.capacity}` : "closed"}</div>
                      </div>
                    ))}
                  </div>
                  {w.hours.map((hour) => (
                    <div key={hour} style={{ display: "contents" }} role="row">
                      <div className="cal-hour" role="rowheader">
                        {pad2(hour)}:00
                      </div>
                      {w.days.map((day) => {
                        const res = reservedAt(day.date, hour);
                        const lv = leaveAt(day.date, hour);
                        const items = blocksAt(day.date, hour);
                        return (
                          <div className={`cal-cell${day.open ? "" : " closed"}`} key={day.date + hour} role="cell">
                            {lv ? (
                              <div className="cal-block leave">
                                <strong>Leave</strong>
                                <div className="cal-ref">
                                  {lv.start} – {lv.end}
                                </div>
                              </div>
                            ) : null}
                            {res ? (
                              <div className="cal-block res">
                                <strong>Reserved</strong>
                                <div className="cal-ref">Walk-ins</div>
                              </div>
                            ) : null}
                            {items.map((b) => (
                              <Link
                                key={b.id}
                                href={`/appointments/${b.id}`}
                                className={`cal-block${b.status === "no_show" ? " noshow" : ""}`}
                                title={`${b.label} · ${b.patientCode} · ${b.providerCode}`}
                              >
                                <strong>{b.label}</strong>
                                <div className="cal-ref">
                                  {pad2(new Date(b.startAt).getHours())}:{pad2(new Date(b.startAt).getMinutes())} · {b.patientCode}
                                  {many ? ` · ${b.providerCode.replace("Provider ", "P")}` : ""}
                                </div>
                              </Link>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
              <div className="legend">
                <span>
                  <i style={{ background: "var(--teal)" }} />
                  Booked or attended
                </span>
                <span>
                  <i style={{ background: "var(--red)" }} />
                  No-show
                </span>
                <span>
                  <i style={{ background: "var(--amber)" }} />
                  Reserved for walk-ins
                </span>
                <span>
                  <i style={{ background: "var(--track)" }} />
                  Unused
                </span>
                <span style={{ marginLeft: "auto" }}>Counts are booked / available slots of 20 minutes, {fmtDayMonth(w.days[0].date)} week.</span>
              </div>
            </Card>
          );
        }}
      </Loader>
    </>
  );
}

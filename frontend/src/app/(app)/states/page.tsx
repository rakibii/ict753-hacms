"use client";

/*
 * Screen 28 · Empty, loading and error states. The shared patterns, rendered
 * with the same components the screens use. Open /states to review them.
 */
import { IconAlert, IconCalendar, IconChart, IconList, IconMail, IconSearch } from "@/components/icons";
import { ButtonLink, EmptyState, ErrorState, LoadingRows, PageHeader } from "@/components/ui";
import { fmtDayLong } from "@/lib/format";
import { useUser } from "@/lib/session";
import { now } from "@/lib/time";
import type { ReactNode } from "react";

function Panel({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className="card flush" style={wide ? { gridColumn: "span 2" } : undefined}>
      <h2 className="card-title" style={{ fontSize: 14.5, padding: "16px 22px", borderBottom: "1px solid var(--line)" }}>
        {title}
      </h2>
      <div style={{ padding: wide ? "20px 22px" : 0 }}>{children}</div>
    </section>
  );
}

export default function StatesPage() {
  const user = useUser();
  return (
    <>
      <PageHeader
        eyebrow="All roles · Shared patterns"
        title="Empty, loading and error states"
        sub="Each panel shows the state as it appears inside its screen. Copy says what happened and what to do next."
      />
      <div className="tiles-3" style={{ alignItems: "stretch" }}>
        <Panel title="Daily queue · empty">
          <EmptyState
            icon={<IconCalendar size={22} />}
            title="No appointments today"
            action={
              <ButtonLink href="/bookings/new" size="sm">
                New booking
              </ButtonLink>
            }
          >
            Nothing is booked at {user.clinicShort ?? "this clinic"} for {fmtDayLong(now())}.
          </EmptyState>
        </Panel>
        <Panel title="Patient search · no match">
          <EmptyState
            icon={<IconSearch size={22} />}
            title="No patient matches PT-0099"
            action={
              <ButtonLink href="/patients" size="sm" variant="secondary">
                Add a fictional patient
              </ButtonLink>
            }
          >
            Check the reference, or add a new fictional patient.
          </EmptyState>
        </Panel>
        <Panel title="Reminder queue · empty">
          <EmptyState icon={<IconMail size={22} />} title="Nothing queued">
            A reminder is queued when an appointment is booked 48 hours or more ahead.
          </EmptyState>
        </Panel>
        <Panel title="Analytics · no data for filter">
          <EmptyState icon={<IconChart size={22} />} title="No eligible appointments">
            Nothing matches this clinic, service and period. Widen the period or choose another clinic.
          </EmptyState>
        </Panel>
        <Panel title="Saved scenarios · empty">
          <EmptyState
            icon={<IconList size={22} />}
            title="No saved runs yet"
            action={
              <ButtonLink href="/capacity" size="sm">
                Run a scenario
              </ButtonLink>
            }
          >
            Each run in Capacity planning is saved here with its assumptions.
          </EmptyState>
        </Panel>
        <Panel title="Any table · loading">
          <LoadingRows label="Loading today's queue…" />
        </Panel>
        <Panel title="Any screen · could not load">
          <ErrorState title="The dashboard could not load" onRetry={() => undefined} />
        </Panel>
        <Panel title="Form · field errors" wide>
          <div className="form-row" style={{ gap: "0 20px" }}>
            <div className="field">
              <label className="field-label" htmlFor="demo-date">
                Date
              </label>
              <input id="demo-date" className="input invalid" defaultValue="Monday 15 March 2027" aria-invalid="true" aria-describedby="demo-date-error" />
              <p className="field-error" id="demo-date-error" role="alert">
                <IconAlert size={14} />
                <span>That date is past the 12-week booking window. Choose a date before 2 March 2027.</span>
              </p>
            </div>
            <div className="field">
              <span className="field-label">Available slots</span>
              <div className="slots-empty invalid">No slot selected</div>
              <p className="field-error" role="alert">
                <IconAlert size={14} />
                <span>Choose a slot before you confirm.</span>
              </p>
            </div>
          </div>
          <p className="muted" style={{ fontSize: 12.5, margin: "6px 0 0" }}>
            Errors appear under the field on submit, are announced to screen readers, and never clear what the user typed.
          </p>
        </Panel>
      </div>
    </>
  );
}

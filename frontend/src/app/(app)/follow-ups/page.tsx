"use client";

/* Screen 10 · Follow-up list. GET /follow-ups; POST /follow-ups/{id}/close. */
import Link from "next/link";
import { useState } from "react";
import { IconList } from "@/components/icons";
import { ButtonLink, Card, EmptyState, Loader, PageHeader, Pill } from "@/components/ui";
import { ApiError, api } from "@/lib/api/client";
import { FOLLOW_UP_LABEL, FOLLOW_UP_TONE, fmtDayShort, fmtStamp, fmtTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import type { FollowUpView } from "@/lib/types";

const CLOSE_REASONS = ["Patient declined", "No answer after two calls", "Rebooked by phone elsewhere", "Duplicate entry"];

function CloseControl({ item, onDone }: { item: FollowUpView; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(CLOSE_REASONS[0]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open)
    return (
      <button type="button" className="btn btn-secondary btn-xs" onClick={() => setOpen(true)}>
        Close
      </button>
    );
  return (
    <span className="row" style={{ justifyContent: "flex-end" }}>
      <label className="sr-only" htmlFor={`reason-${item.id}`}>
        Reason for closing
      </label>
      <select id={`reason-${item.id}`} className="select select-sm" value={reason} onChange={(e) => setReason(e.target.value)} style={{ minWidth: 200 }}>
        {CLOSE_REASONS.map((r) => (
          <option key={r}>{r}</option>
        ))}
      </select>
      <button
        type="button"
        className="btn btn-primary btn-xs"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          try {
            await api.post(`/follow-ups/${item.id}/close`, { reason });
            onDone();
          } catch (e) {
            setError(e instanceof ApiError ? e.detail : "Could not close.");
            setPending(false);
          }
        }}
      >
        Close item
      </button>
      <button type="button" className="link-btn" onClick={() => setOpen(false)}>
        Keep
      </button>
      {error ? <span className="field-error">{error}</span> : null}
    </span>
  );
}

export default function FollowUpsPage() {
  const user = useUser();
  const state = useApi<FollowUpView[]>("/follow-ups", { live: true });
  const count = state.data?.length;

  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title="Follow-up list"
        sub={count === undefined ? "Loading…" : `${count} appointment${count === 1 ? "" : "s"} ended without a visit and still need rebooking`}
        actions={
          <ButtonLink href="/dashboard" variant="white">
            Back to dashboard
          </ButtonLink>
        }
      />
      <div className="stack">
        <Loader state={state} label="Loading the follow-up list…">
          {(items) => (
            <Card flush>
              {items.length === 0 ? (
                <EmptyState icon={<IconList size={22} />} title="Nothing to follow up">
                  Every no-show and cancellation has been rebooked or closed.
                </EmptyState>
              ) : (
                <>
                  <div className="table-wrap">
                    <table className="table" style={{ minWidth: 760 }}>
                      <thead>
                        <tr>
                          <th scope="col">Patient</th>
                          <th scope="col">Was booked</th>
                          <th scope="col">Reason</th>
                          <th scope="col">Added</th>
                          <th scope="col" className="right">
                            Action
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((f) => {
                          const a = f.appointment;
                          return (
                            <tr key={f.id}>
                              <td>
                                <Link href={`/appointments/${a.id}`} className="mono" style={{ color: "var(--ink)", fontWeight: 600 }}>
                                  {a.patientCode}
                                </Link>
                              </td>
                              <td>
                                {fmtDayShort(a.startAt)}, {fmtTime(a.startAt)}
                                <span className="table-sub">{a.serviceName}</span>
                              </td>
                              <td>
                                <Pill tone={FOLLOW_UP_TONE[f.reason]}>{FOLLOW_UP_LABEL[f.reason]}</Pill>
                              </td>
                              <td className="mono muted" style={{ fontSize: 12.5 }}>
                                {fmtStamp(f.addedAt)}
                              </td>
                              <td className="right nowrap">
                                <span className="row" style={{ justifyContent: "flex-end", gap: 14 }}>
                                  <Link
                                    href={`/bookings/new?patient=${a.patientCode}&service=${a.serviceId}&provider=${a.providerId}&followUp=${f.id}`}
                                    style={{ fontWeight: 600 }}
                                  >
                                    Rebook
                                  </Link>
                                  <CloseControl item={f} onDone={state.reload} />
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="card-foot">Showing {items.length}, newest first. Closing an item asks for a reason, such as patient declined.</p>
                </>
              )}
            </Card>
          )}
        </Loader>
        <Card>
          <h2 className="card-title" style={{ marginBottom: 16 }}>
            How items get here
          </h2>
          <div className="tiles-4" style={{ gap: 20 }}>
            {[
              "A no-show is recorded",
              "A late cancellation is recorded",
              "A cancellation is saved with Add to the follow-up list ticked",
              "A manager moves an appointment off a provider's leave for rescheduling",
            ].map((t) => (
              <p key={t} className="row" style={{ alignItems: "flex-start", gap: 10, margin: 0, paddingTop: 12, borderTop: "1px solid var(--line)", flexWrap: "nowrap" }}>
                <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--teal)", marginTop: 8, flex: "none" }} aria-hidden="true" />
                <span>{t}</span>
              </p>
            ))}
          </div>
          <p className="muted" style={{ fontSize: 12.5, margin: "20px 0 0" }}>
            An item leaves the list when the patient is rebooked or the item is closed with a reason. Both are written to the status history.
          </p>
        </Card>
      </div>
    </>
  );
}

"use client";

/* Screen 26 · Audit log. GET /audit?outcome&user; GET /audit/export.csv. Scenario 6. */
import { useState } from "react";
import { Card, Dark, EmptyState, Loader, PageHeader, Pill, TableWrap } from "@/components/ui";
import { api, downloadText, qs } from "@/lib/api/client";
import { fmtDateTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import type { AuditView, UserView } from "@/lib/types";

function entityText(e: AuditView): string {
  if (!e.entityId) return e.entity;
  if (e.entity === "appointment") return `#${e.entityId}`;
  if (e.entity === "kpis" || e.entity === "provider") return e.entityId;
  return `${e.entity} ${e.entityId}`;
}

export default function AuditPage() {
  const user = useUser();
  const [outcome, setOutcome] = useState("all");
  const [who, setWho] = useState("all");
  const users = useApi<UserView[]>("/users");
  const state = useApi<AuditView[]>(`/audit${qs({ outcome, user: who })}`, { live: true });

  const exportCsv = async () => {
    const csv = await api.get<string>(`/audit/export.csv${qs({ outcome, user: who })}`);
    downloadText("hacms-audit.csv", csv);
  };

  return (
    <>
      <PageHeader eyebrow={eyebrowFor(user)} title="Audit log" sub="Every permission decision and configuration change, across all clinics" />
      <div className="filters">
        <label className="filter-label" htmlFor="outcome">
          Outcome
        </label>
        <select id="outcome" className="select select-sm" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
          <option value="all">All outcomes</option>
          <option value="denied">Denied only</option>
          <option value="allowed">Allowed only</option>
        </select>
        <label className="filter-label" htmlFor="who">
          User
        </label>
        <select id="who" className="select select-sm" value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="all">All users</option>
          {users.data?.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-white btn-sm" style={{ marginLeft: "auto" }} onClick={exportCsv}>
          Export
        </button>
      </div>
      <div className="stack">
        <Loader state={state} label="Loading the audit log…">
          {(rows) => (
            <Card flush>
              {rows.length === 0 ? (
                <EmptyState title="Nothing matches these filters">Widen the outcome or choose another user.</EmptyState>
              ) : (
                <TableWrap label="Audit log">
                  <table className="table" style={{ minWidth: 760 }}>
                    <thead>
                      <tr>
                        <th scope="col">When</th>
                        <th scope="col">User</th>
                        <th scope="col">Action</th>
                        <th scope="col">Entity</th>
                        <th scope="col" className="right">
                          Outcome
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(0, 120).map((e) => (
                        <tr key={e.id} className={e.outcome === "denied" ? "denied" : undefined}>
                          <td className="mono muted nowrap" style={{ fontSize: 12.5 }}>
                            {fmtDateTime(e.at)}
                          </td>
                          <td>{e.userName}</td>
                          <td className="mono muted" style={{ fontSize: 12.5 }} title={e.detail ? JSON.stringify(e.detail) : undefined}>
                            {e.action}
                          </td>
                          <td className="mono muted" style={{ fontSize: 12.5 }}>
                            {entityText(e)}
                          </td>
                          <td className="right">{e.outcome === "denied" ? <Pill tone="red">Denied</Pill> : <Pill tone="teal">Allowed</Pill>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              )}
              <p className="card-foot">
                Showing {Math.min(rows.length, 120)} of {rows.length} entries from the last 14 days, newest first. Hover an action to see its detail.
              </p>
            </Card>
          )}
        </Loader>
        <div className="grid-even">
          <Dark eyebrow="Scenario 6" tone="red" code={"HTTP 403 Forbidden\nreason: role or clinic scope"}>
            <p>An unauthorised user tries to edit another clinic&apos;s appointment, is denied, and the attempt is logged.</p>
          </Dark>
          <Card>
            <h2 className="card-title" style={{ marginBottom: 10 }}>
              401 and 403 are different
            </h2>
            <p className="muted" style={{ margin: 0, lineHeight: 1.6 }}>
              No token is 401 — we do not know who you are. A signed-in user without the right is 403. Collapsing the two would tell an attacker which accounts exist.
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}

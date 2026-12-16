"use client";

/* Screen 22 · Users and roles. GET /users; GET /roles/permissions. */
import Link from "next/link";
import { useEffect, useState } from "react";
import { IconArrowRight, IconCheck } from "@/components/icons";
import { ButtonLink, Card, Dark, Loader, PageHeader, Pill, TableWrap } from "@/components/ui";
import { qs } from "@/lib/api/client";
import { ROLE_LABEL } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { eyebrowFor, useUser } from "@/lib/session";
import type { PermissionRow, Role, UserView } from "@/lib/types";

const ROLE_COLS: { role: Role; short: string }[] = [
  { role: "reception", short: "Rec" },
  { role: "clinic_manager", short: "Mgr" },
  { role: "provider", short: "Prov" },
  { role: "administrator", short: "Adm" },
];

export default function UsersPage() {
  const user = useUser();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const users = useApi<UserView[]>(`/users${qs({ q: debounced })}`);
  const matrix = useApi<PermissionRow[]>("/roles/permissions");
  const all = useApi<UserView[]>("/users");
  const clinicCount = new Set((all.data ?? []).map((u) => u.clinicId).filter(Boolean)).size;

  return (
    <>
      <PageHeader
        eyebrow={eyebrowFor(user)}
        title="Users and roles"
        sub={all.data ? `${all.data.length} accounts across ${clinicCount === 3 ? "three" : clinicCount} clinics` : "Loading…"}
        actions={<ButtonLink href="/admin/users/new">Add user</ButtonLink>}
      />
      <div className="grid-main">
        <Card flush>
          <div className="card-head">
            <h2 className="card-title">Accounts</h2>
            <input className="search" placeholder="Search name or clinic" aria-label="Search name or clinic" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Loader state={users} label="Loading accounts…">
            {(list) => (
              <div className="table-wrap">
                <table className="table" style={{ minWidth: 520 }}>
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Role</th>
                      <th scope="col">Clinic</th>
                      <th scope="col" className="right">
                        State
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <Link href={`/admin/users/${u.id}`} style={{ color: "var(--ink)", fontWeight: 500 }}>
                            {u.name}
                          </Link>
                          <span className="table-sub mono" style={{ fontSize: 11.5 }}>
                            {u.email}
                          </span>
                        </td>
                        <td className="muted">{ROLE_LABEL[u.role]}</td>
                        <td className="muted">{u.clinicShort ?? "All clinics"}</td>
                        <td className="right">
                          {u.active ? u.failedSignIns >= 5 ? <Pill tone="amber">Locked</Pill> : <Pill tone="teal">Active</Pill> : <Pill tone="grey">Disabled</Pill>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Loader>
        </Card>
        <div className="stack">
          <Card flush>
            <div className="card-head">
              <div>
                <h2 className="card-title">Permission matrix</h2>
                <p className="card-sub">The interface&apos;s copy. The binding check runs in the API on every request.</p>
              </div>
            </div>
            <Loader state={matrix} label="Loading permissions…">
              {(rows) => (
                <TableWrap label="Permissions by role">
                  <table className="table matrix compact">
                    <thead>
                      <tr>
                        <th scope="col">Permission</th>
                        {ROLE_COLS.map((c) => (
                          <th scope="col" key={c.role} title={ROLE_LABEL[c.role]}>
                            {c.short}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.permission}>
                          <td title={r.permission}>{r.label}</td>
                          {ROLE_COLS.map((c) => (
                            <td key={c.role}>
                              {r.roles.includes(c.role) ? (
                                <span className="check-box" role="img" aria-label="allowed">
                                  <IconCheck size={11} />
                                </span>
                              ) : (
                                <span className="dash" aria-label="not allowed">
                                  –
                                </span>
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              )}
            </Loader>
          </Card>
          <Dark eyebrow="Enforcement">
            <p>Disabling an account revokes its token on the next request. Nothing is deleted — the audit trail has to outlive the account.</p>
            <p style={{ marginTop: 16 }}>
              <Link href="/admin/audit">
                Open the audit log <IconArrowRight size={14} />
              </Link>
            </p>
          </Dark>
        </div>
      </div>
    </>
  );
}

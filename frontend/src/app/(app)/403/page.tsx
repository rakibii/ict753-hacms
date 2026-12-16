"use client";

/* Screen 27 · Access denied (403). Any request answered 403 lands here; 401 returns to Sign in. */
import { useEffect, useState } from "react";
import { DENIED_KEY } from "@/components/AppShell";
import { IconClock, IconLock } from "@/components/icons";
import { ButtonLink, Card, Dark, PageHeader } from "@/components/ui";
import { ROLE_LABEL, fmtDateLong, fmtTime } from "@/lib/format";
import { homeFor, useUser } from "@/lib/session";

export default function AccessDeniedPage() {
  const user = useUser();
  const [info, setInfo] = useState<{ action: string | null; at: string } | null>(null);
  useEffect(() => {
    const raw = sessionStorage.getItem(DENIED_KEY);
    setInfo(raw ? JSON.parse(raw) : { action: null, at: new Date().toISOString() });
  }, []);

  const where = user.clinicName ? `in ${user.clinicName}` : "across all clinics";
  return (
    <>
      <PageHeader eyebrow="Error 403 · Access denied" eyebrowTone="red" title="You do not have access to this" sub="The page you opened is outside your clinic or your role" />
      <div className="grid-main">
        <Card>
          <span
            style={{
              display: "inline-flex",
              width: 48,
              height: 48,
              borderRadius: 12,
              background: "var(--red-tint)",
              color: "var(--red)",
              alignItems: "center",
              justifyContent: "center",
              marginBottom: 22,
            }}
          >
            <IconLock size={20} />
          </span>
          <p style={{ fontSize: 15, lineHeight: 1.65, margin: "0 0 14px" }}>
            The server refused the request, so nothing was shown or changed. Your account works {where} as {ROLE_LABEL[user.role]}.
          </p>
          {info ? (
            <p style={{ fontSize: 15, lineHeight: 1.65, margin: "0 0 14px" }}>
              This attempt was recorded in the audit log at {fmtTime(info.at)} on {fmtDateLong(info.at)}.
            </p>
          ) : null}
          <p className="muted" style={{ lineHeight: 1.6, margin: 0 }}>
            If you need this record for your work, ask a clinic manager or your administrator.
          </p>
          <div className="actions">
            <ButtonLink href={homeFor(user.role)} className="btn-grow">
              Back to {user.role === "administrator" ? "users and roles" : user.role === "provider" ? "my sessions" : "dashboard"}
            </ButtonLink>
            {user.role === "reception" || user.role === "clinic_manager" ? (
              <ButtonLink href="/patients" variant="secondary">
                Find a patient
              </ButtonLink>
            ) : null}
          </div>
        </Card>
        <div className="stack">
          <Dark eyebrow="Scenario 6" tone="red" code={`HTTP 403 Forbidden\naudit: ${info?.action ?? "request"} · denied`}>
            <p>An unauthorised user tries to edit another clinic&apos;s appointment, is denied, and the attempt is logged. The message names no details of the record.</p>
          </Dark>
          <Card>
            <h2 className="card-title" style={{ marginBottom: 6 }}>
              Signed out (401)
            </h2>
            <p className="muted" style={{ margin: "0 0 16px", fontSize: 13.5 }}>
              When a session ends, the app returns to Sign in and shows this message above the form.
            </p>
            <div className="callout callout-field" style={{ color: "var(--ink)" }}>
              <IconClock size={17} />
              <p>Your session ended. Sign in again to continue.</p>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

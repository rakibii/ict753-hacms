"use client";

/* The page of a module that is not in the 70% milestone build: what it will do, and its design. */
import { ButtonLink, Card, CardTitle, Dark, PageHeader } from "./ui";
import { PLANNED } from "@/lib/milestone";
import { homeFor, useUser } from "@/lib/session";

export function PlannedModule({ id }: { id: keyof typeof PLANNED }) {
  const user = useUser();
  const m = PLANNED[id];
  return (
    <>
      <PageHeader
        eyebrow="Not in this build"
        title={m.title}
        sub="Scheduled for Weeks 9–10 in the project plan"
        actions={
          <ButtonLink href="/progress" variant="white">
            Build progress
          </ButtonLink>
        }
      />
      <div className="grid-main">
        <Card>
          <CardTitle sub="A picture of the design, not a working screen.">Design mock-up</CardTitle>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="design-preview" src={m.design.src} width={m.design.width} height={m.design.height} alt={`Design mock-up of the ${m.title} screen`} />
        </Card>
        <div className="stack">
          <Card>
            <CardTitle>What it will do</CardTitle>
            <ul className="plain-list">
              {m.points.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
            <div className="actions">
              <ButtonLink href={homeFor(user.role)} variant="secondary">
                Back to {user.role === "administrator" ? "users and roles" : "the dashboard"}
              </ButtonLink>
            </div>
          </Card>
          <Dark eyebrow="Already in this build">
            <p>{m.here}</p>
          </Dark>
        </div>
      </div>
    </>
  );
}

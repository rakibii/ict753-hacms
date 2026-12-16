"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { startFor, useSession } from "@/lib/session";

export default function Home() {
  const { user, ready } = useSession();
  const router = useRouter();
  useEffect(() => {
    if (ready) router.replace(user ? startFor(user) : "/login");
  }, [ready, user, router]);
  return <div className="boot">Loading HACMS…</div>;
}

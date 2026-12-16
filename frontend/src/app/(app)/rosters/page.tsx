"use client";

/* Rosters menu item: opens the first provider at the manager's clinic. */
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Card, ErrorState, LoadingRows } from "@/components/ui";
import { useApi } from "@/lib/hooks";
import type { ProviderView } from "@/lib/types";

export default function RostersIndex() {
  const router = useRouter();
  const state = useApi<ProviderView[]>("/providers");
  useEffect(() => {
    const first = state.data?.find((p) => p.active);
    if (first) router.replace(`/rosters/${first.id}`);
  }, [state.data, router]);
  return <Card flush>{state.error ? <ErrorState title="Providers could not load" error={state.error} onRetry={state.reload} /> : <LoadingRows label="Opening rosters…" />}</Card>;
}

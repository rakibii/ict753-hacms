"use client";

import { useParams } from "next/navigation";
import { UserForm } from "@/components/UserForm";
import { Loader } from "@/components/ui";
import { useApi } from "@/lib/hooks";
import type { UserView } from "@/lib/types";

export default function EditUserPage() {
  const { id } = useParams<{ id: string }>();
  const state = useApi<UserView>(`/users/${id}`);
  return (
    <Loader state={state} label="Loading the account…">
      {(u) => <UserForm key={u.id} existing={u} />}
    </Loader>
  );
}

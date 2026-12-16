import { redirect } from "next/navigation";

/* Hidden: this page is not part of the interface, so its old address goes to the signed-in home page. */
export default function ProgressPage() {
  redirect("/");
}

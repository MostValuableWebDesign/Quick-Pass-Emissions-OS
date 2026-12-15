import { redirect } from "next/navigation";
import { requireRole } from "@/lib/require-role";
export default async function Overview() {
  await requireRole(["OWNER"]);
  redirect("/dashboard#attention-heading");
}

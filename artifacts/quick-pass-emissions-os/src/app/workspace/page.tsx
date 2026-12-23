import { notFound } from "next/navigation";
import { enabled } from "@/modules/identity/boundary";
import { Workspace } from "./workspace";

export const dynamic = "force-dynamic";
export default function Page() {
  if (!enabled()) notFound();
  return <Workspace />;
}

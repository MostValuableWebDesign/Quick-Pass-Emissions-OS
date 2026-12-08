import { redirect } from "next/navigation";
import { currentUser } from "@/lib/access";
import { currentResumeStep, openSetup, setupPending } from "@/modules/setup/service";

export const dynamic = "force-dynamic";

/** Resume where the owner left off (the first unsaved step, or the saved position). */
export default async function SetupStart() {
  const user = await currentUser();
  if (!(await setupPending(user.role))) redirect("/dashboard");
  const open = await openSetup(user.id, user.role);
  redirect(`/setup/${currentResumeStep(open.setup, open.stepOptions)}`);
}

import { redirect } from "next/navigation";
import { briefStatusPath } from "@/modules/georgia-brief/rules";

export default function FormerEditorialDesk() {
  redirect(briefStatusPath);
}

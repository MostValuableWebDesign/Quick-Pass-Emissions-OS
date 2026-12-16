import { currentUser } from "@/lib/access";
import {
  cancelPersonalImage,
  completePersonalImage,
  preparePersonalImage,
  removePersonalImage,
} from "@/modules/personal/image-storage";
import {
  expenseError,
  expenseResponse,
  trustedExpenseRequest,
} from "@/modules/personal/expense-http";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const actor = await currentUser();
  try {
    trustedExpenseRequest(request);
    const command = await request.json();
    if (command.op === "prepare")
      return expenseResponse(await preparePersonalImage(actor.id, command));
    if (command.op === "complete" && typeof command.id === "string" && command.id.length <= 160)
      return expenseResponse(await completePersonalImage(actor.id, command.id));
    if (command.op === "delete" && typeof command.id === "string" && command.id.length <= 160)
      return expenseResponse(await removePersonalImage(actor.id, command.id));
    if (command.op === "cancel" && typeof command.id === "string" && command.id.length <= 160)
      return expenseResponse(await cancelPersonalImage(actor.id, command.id));
    throw new Error("Choose an image action.");
  } catch (error) {
    return expenseError(error);
  }
}

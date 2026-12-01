import { currentUser } from "@/lib/access";
import {
  expenseError,
  expenseResponse,
  trustedExpenseRequest,
} from "@/modules/personal/expense-http";
import { draftPersonalSummaryNarrative } from "@/modules/personal/narrative";

export async function POST(request: Request) {
  const actor = await currentUser();
  try {
    trustedExpenseRequest(request);
    return expenseResponse({
      draft: await draftPersonalSummaryNarrative(actor.id, await request.json()),
    });
  } catch (error) {
    return expenseError(error);
  }
}

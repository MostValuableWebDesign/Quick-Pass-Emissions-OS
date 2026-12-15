import { currentUser } from "@/lib/access";
import { hasBusinessWideAccess } from "@/lib/tenancy/scope";
import { collectionDetail } from "@/modules/collections/accounts";
import { createCollectionStatementPdf } from "@/modules/collections/documents";
import { invoiceIssuerProfile } from "@/modules/setup/branding";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (!(await hasBusinessWideAccess()))
    return new Response("Access denied.", { status: 403, headers });
  const { id } = await params;
  if (!/^[\w-]{1,100}$/.test(id))
    return new Response("Dealership not found.", { status: 404, headers });
  const data = await collectionDetail(user.id, id);
  if (!data) return new Response("Dealership not found.", { status: 404, headers });
  const pdf = await createCollectionStatementPdf({
    today: data.today,
    dealership: data.dealer.name,
    issuer: await invoiceIssuerProfile(),
    invoices: data.invoices.filter((invoice) => invoice.state === "SENT"),
  });
  return new Response(new Uint8Array(pdf), {
    headers: {
      ...headers,
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="Dealership-account-statement.pdf"',
    },
  });
}

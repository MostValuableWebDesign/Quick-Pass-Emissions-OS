import { requireRole } from "@/lib/require-role";
import { sourceText } from "@/modules/gcaf/retrieval/view";

export async function GET(request: Request) {
  const owner = await requireRole(["OWNER"]);
  const params = new URL(request.url).searchParams;
  try {
    const text = await sourceText(
      owner.id,
      params.get("job") || "",
      Number(params.get("page")),
    );
    return new Response(text, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch {
    return new Response(null, {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }
}

import { currentUser } from "@/lib/access";
import { downloadPersonalImage } from "@/modules/personal/image-storage";
export const runtime = "nodejs";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await currentUser();
  try {
    const { image, bytes } = await downloadPersonalImage(actor.id, (await params).id);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": image.mimeType,
        "Content-Disposition": `inline; filename="${image.filename.replace(/[^a-zA-Z0-9._ -]/g, "_")}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
      },
    });
  } catch {
    return new Response("Image unavailable.", {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
}

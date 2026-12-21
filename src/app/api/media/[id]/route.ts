import { Media } from "@/lib/models";
import { withAuth, bad } from "@/lib/api";
import { brandFilter } from "@/lib/auth";
import { objectId } from "@/lib/validation";
type Ctx = { params: Promise<{ id: string }> };
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const media = await Media.findOne({ _id: objectId(id), ...brandFilter("brand") }).select("+data");
    if (!media) return bad("no such media", 404);
    return new Response(new Uint8Array(media.data), { headers: { "content-type": media.mime, "content-disposition": "inline", "x-content-type-options": "nosniff", "cache-control": "private, no-store", "content-security-policy": "default-src 'none'; sandbox" } });
  });
}

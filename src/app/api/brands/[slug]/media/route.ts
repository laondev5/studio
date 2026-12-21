import { NextResponse } from "next/server";
import { Brand, Media, logActivity } from "@/lib/models";
import { withAuth, who, bad } from "@/lib/api";
import { brandFilter } from "@/lib/auth";
import { currentAuth } from "@/lib/auth-context";
import { readJson, stringField } from "@/lib/validation";
type Ctx = { params: Promise<{ slug: string }> };
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { slug } = await params;
    const brand = await Brand.findOne({ slug, ...brandFilter() }).lean();
    if (!brand) return bad("no such brand", 404);
    return NextResponse.json(await Media.find({ brand: brand._id }).select("name mime size rights createdAt").sort({ createdAt: -1 }).limit(500).lean());
  });
}
export async function POST(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { slug } = await params;
    const brand = await Brand.findOne({ slug, ...brandFilter() }).lean();
    if (!brand) return bad("no such brand", 404);
    const body = await readJson(req, ["name", "dataURL", "rights"], 4_300_000);
    const name = stringField(body.name, "name", 200, true)!;
    const rights = stringField(body.rights, "rights/provenance", 2000, true)!;
    if (typeof body.dataURL !== "string") return bad("raster image data required");
    const match = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(body.dataURL);
    if (!match) return bad("only PNG, JPEG, GIF and WebP images are supported");
    const data = Buffer.from(match[2], "base64");
    if (data.length > 3_000_000 || data.length < 12) return bad("image must be between 12 bytes and 3 MB", 413);
    const mime = match[1];
    const valid = mime === "image/png" ? data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) : mime === "image/jpeg" ? data[0] === 255 && data[1] === 216 && data[2] === 255 : mime === "image/gif" ? ["GIF87a", "GIF89a"].includes(data.toString("ascii", 0, 6)) : data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP";
    if (!valid || data.toString("base64") !== match[2]) return bad("image type does not match its bytes");
    const media = await Media.create({ brand: brand._id, name, rights, mime: mime as "image/png", data, size: data.length, createdBy: currentAuth().user.id });
    await logActivity(brand._id, who(req), "media uploaded", String(media._id), name);
    return NextResponse.json({ _id: media._id, name, mime, size: data.length, rights }, { status: 201 });
  });
}

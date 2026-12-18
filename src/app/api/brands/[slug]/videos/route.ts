import { NextResponse } from "next/server";
import { Brand, Video, logActivity } from "@/lib/models";
import { withDb, bad, who } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { slug } = await params;
  const month = new URL(req.url).searchParams.get("month");
  return withDb(async () => {
    const brand = await Brand.findOne({ slug }).lean();
    if (!brand) return bad("no such brand", 404);
    const q: Record<string, unknown> = { brand: brand._id };
    if (month) q.month = month;
    return NextResponse.json(await Video.find(q).sort({ date: 1, code: 1 }).lean());
  });
}

export async function POST(req: Request, { params }: Ctx) {
  const { slug } = await params;
  const body = await req.json().catch(() => null);
  if (!body?.title) return bad("title is required");
  return withDb(async () => {
    const brand = await Brand.findOne({ slug }).lean();
    if (!brand) return bad("no such brand", 404);
    const seq = await Video.countDocuments({ brand: brand._id });
    const code = body.code || `${slug.split("-").map((s) => s[0]).join("").toUpperCase()}-${String(seq + 1).padStart(3, "0")}`;
    const video = await Video.create({ ...body, brand: brand._id, code, updatedBy: who(req) });
    await logActivity(brand._id, who(req), "created", code, body.title);
    return NextResponse.json(video, { status: 201 });
  });
}

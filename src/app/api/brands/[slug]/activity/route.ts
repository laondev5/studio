import { NextResponse } from "next/server";
import { Brand, Activity } from "@/lib/models";
import { withDb, bad } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { slug } = await params;
  const limit = Number(new URL(req.url).searchParams.get("limit") || 40);
  return withDb(async () => {
    const brand = await Brand.findOne({ slug }).lean();
    if (!brand) return bad("no such brand", 404);
    const items = await Activity.find({ brand: brand._id }).sort({ createdAt: -1 }).limit(Math.min(limit, 200)).lean();
    return NextResponse.json(items);
  });
}

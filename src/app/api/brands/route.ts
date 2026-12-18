import { NextResponse } from "next/server";
import { Brand, Video } from "@/lib/models";
import { withDb, bad } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET() {
  return withDb(async () => {
    const brands = await Brand.find().sort({ kind: 1, name: 1 }).lean();
    const counts = await Video.aggregate([
      { $group: { _id: "$brand", total: { $sum: 1 }, posted: { $sum: { $cond: [{ $eq: ["$status", "posted"] }, 1, 0] } } } },
    ]);
    const byId = Object.fromEntries(counts.map((c) => [String(c._id), c]));
    return NextResponse.json(
      brands.map((b) => ({
        ...b,
        videoCount: byId[String(b._id)]?.total ?? 0,
        postedCount: byId[String(b._id)]?.posted ?? 0,
      })),
    );
  });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body?.name) return bad("name is required");
  const slug = String(body.slug || body.name)
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
  if (!slug) return bad("could not derive a slug");
  return withDb(async () => {
    if (await Brand.exists({ slug })) return bad(`a brand with slug "${slug}" already exists`, 409);
    const brand = await Brand.create({
      ...body,
      slug,
      cadence: body.cadence ?? { videos_per_month: 8, per_week: 2, days: "Tuesday 19:30, Friday 20:00" },
    });
    return NextResponse.json(brand, { status: 201 });
  });
}

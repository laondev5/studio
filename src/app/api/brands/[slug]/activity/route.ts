import { NextResponse } from "next/server";
import { Brand, Activity } from "@/lib/models";
import { Campaign } from "@/lib/campaign-models";
import { withAuth, bad } from "@/lib/api";
import { brandFilter } from "@/lib/auth";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ slug: string }> };

export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { slug } = await params;
    const raw = new URL(req.url).searchParams.get("limit") ?? "40";
    if (!/^\d{1,3}$/.test(raw)) return bad("limit must be an integer from 1 to 200");
    const limit = Number(raw);
    if (limit < 1 || limit > 200) return bad("limit must be an integer from 1 to 200");
    const brand = await Brand.findOne({ slug, ...brandFilter() }).lean();
    if (!brand) return bad("no such brand", 404);
    const [items, cardEvents] = await Promise.all([
      Activity.find({ brand: brand._id }).sort({ createdAt: -1 }).limit(limit).lean(),
      Campaign.aggregate<{ createdAt: Date }>([
        { $match: { brand: brand._id } }, { $project: { cardAudit: { $slice: ["$cardAudit", -limit] } } },
        { $unwind: "$cardAudit" }, { $match: { "cardAudit.createdAt": { $type: "date" } } },
        { $replaceWith: { $mergeObjects: ["$cardAudit", { brand: brand._id }] } }, { $sort: { createdAt: -1 } }, { $limit: limit },
      ]),
    ]);
    return NextResponse.json([...items, ...cardEvents].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, limit));
  });
}

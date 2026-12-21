import { NextResponse } from "next/server";
import { Brand, Board, logActivity } from "@/lib/models";
import { Campaign } from "@/lib/campaign-models";
import { withAuth, who, bad } from "@/lib/api";
import { brandFilter } from "@/lib/auth";
import { currentAuth } from "@/lib/auth-context";
import { readJson, stringField } from "@/lib/validation";
import { CAMPAIGN_KEYS, campaignFields, validateCampaignRange } from "@/lib/campaigns";
type Ctx = { params: Promise<{ slug: string }> };
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { slug } = await params;
    const brand = await Brand.findOne({ slug, ...brandFilter() }).lean();
    if (!brand) return bad("no such brand", 404);
    return NextResponse.json(await Campaign.find({ brand: brand._id }).select("-cards -cardAudit").sort({ updatedAt: -1 }).limit(200).lean());
  });
}
export async function POST(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { slug } = await params;
    const brand = await Brand.findOne({ slug, ...brandFilter() }).lean();
    if (!brand) return bad("no such brand", 404);
    const body = await readJson(req, CAMPAIGN_KEYS, 150000);
    const name = stringField(body.name, "name", 200, true)!;
    const patch = campaignFields(body);
    validateCampaignRange(patch);
    const board = await Board.create({ brand: brand._id, name: `Ads: ${name}`, kind: "campaign", updatedBy: who(req) });
    const campaign = await Campaign.create({ ...patch, name, brand: brand._id, board: board._id, updatedBy: currentAuth().user.id });
    await logActivity(brand._id, who(req), "campaign created", String(campaign._id), name);
    return NextResponse.json(campaign, { status: 201 });
  });
}

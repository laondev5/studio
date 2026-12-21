import { NextResponse } from "next/server";
import { Brand, logActivity } from "@/lib/models";
import { Campaign, CampaignReview } from "@/lib/campaign-models";
import { withAuth, who, bad } from "@/lib/api";
import { currentAuth } from "@/lib/auth-context";
import { readJson, timestamp } from "@/lib/validation";
import { scopedCampaign, CAMPAIGN_KEYS, campaignFields, validateCampaignRange, nextRevision } from "@/lib/campaigns";
type Ctx = { params: Promise<{ id: string }> };
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const { campaign, board } = await scopedCampaign(id);
    const [brand, reviews] = await Promise.all([
      Brand.findById(campaign.brand).select("name slug palette").lean(),
      CampaignReview.find({ campaign: campaign._id, brand: campaign.brand }).sort({ createdAt: -1 }).limit(200).lean(),
    ]);
    const { cards, cardAudit: _audit, ...details } = campaign;
    return NextResponse.json({ campaign: details, board, brand, cards, reviews, cardsAt: campaign.cardsAt });
  });
}
export async function PATCH(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const { campaign } = await scopedCampaign(id);
    const body = await readJson(req, [...CAMPAIGN_KEYS, "expectedAt"], 150000);
    const expectedAt = timestamp(body.expectedAt);
    if (expectedAt.getTime() !== campaign.updatedAt.getTime()) return bad("campaign changed; reload before saving", 409);
    const patch = campaignFields(body);
    if (!Object.keys(patch).length) return bad("at least one editable field is required");
    validateCampaignRange({ ...campaign, ...patch });
    const saved = await Campaign.findOneAndUpdate({ _id: campaign._id, brand: campaign.brand, updatedAt: expectedAt }, { $set: { ...patch, updatedBy: currentAuth().user.id, updatedAt: nextRevision(campaign.updatedAt) } }, { returnDocument: "after", runValidators: true, timestamps: false }).select("-cards -cardAudit").lean();
    if (!saved) return bad("campaign changed; reload before saving", 409);
    await logActivity(campaign.brand, who(req), "campaign updated", id, Object.keys(patch).join(", "));
    return NextResponse.json(saved);
  });
}

import { NextResponse } from "next/server";
import { CampaignReview } from "@/lib/campaign-models";
import { logActivity } from "@/lib/models";
import { withAuth, who, bad } from "@/lib/api";
import { currentAuth } from "@/lib/auth-context";
import { readJson, stringField, timestamp } from "@/lib/validation";
import { scopedCampaign } from "@/lib/campaigns";
type Ctx = { params: Promise<{ id: string }> };
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const { campaign } = await scopedCampaign(id);
    return NextResponse.json(await CampaignReview.find({ campaign: campaign._id, brand: campaign.brand }).sort({ createdAt: -1 }).limit(200).lean());
  });
}
export async function POST(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const body = await readJson(req, ["decision", "comment", "campaignAt", "boardAt", "cardsAt"], 16000);
    const { campaign, board } = await scopedCampaign(id);
    if (typeof body.decision !== "string" || !["comment", "approve", "request-changes"].includes(body.decision)) return bad("invalid review decision");
    const comment = stringField(body.comment, "review comment", 10000, true)!;
    const campaignAt = timestamp(body.campaignAt), boardAt = timestamp(body.boardAt), cardsAt = timestamp(body.cardsAt);
    if (campaign.updatedAt.getTime() !== campaignAt.getTime() || board.updatedAt.getTime() !== boardAt.getTime() || campaign.cardsAt.getTime() !== cardsAt.getTime()) return bad("campaign changed; reload before reviewing", 409);
    const { user } = currentAuth();
    const review = await CampaignReview.create({ brand: campaign.brand, campaign: campaign._id, user: user.id, userName: user.name, decision: body.decision as "comment", comment, campaignAt, boardAt, cardsAt });
    await logActivity(campaign.brand, who(req), `campaign review: ${body.decision}`, id, comment);
    return NextResponse.json(review, { status: 201 });
  }, { review: true });
}

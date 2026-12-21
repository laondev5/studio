import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { Campaign } from "@/lib/campaign-models";
import { withAuth, bad } from "@/lib/api";
import { currentAuth } from "@/lib/auth-context";
import { readJson, stringField } from "@/lib/validation";
import { CARD_KEYS, cardFields, scopedCampaign, validateEvidence, nextRevision } from "@/lib/campaigns";
type Ctx = { params: Promise<{ id: string }> };
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const { campaign } = await scopedCampaign(id);
    return NextResponse.json(campaign.cards);
  });
}
export async function POST(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const { campaign } = await scopedCampaign(id);
    const body = await readJson(req, CARD_KEYS, 150000);
    const title = stringField(body.title, "title", 200, true)!;
    if (!("kind" in body)) return bad("card kind is required");
    const patch = await cardFields(body, campaign.brand);
    validateEvidence(patch);
    if (campaign.cards.length >= 1000) return bad("campaign has reached its card limit");
    if (Buffer.byteLength(JSON.stringify(campaign.cards), "utf8") + Buffer.byteLength(JSON.stringify(patch), "utf8") > 8_000_000) return bad("campaign cards exceed the 8 MB budget", 413);
    const { user } = currentAuth();
    const at = nextRevision(campaign.cardsAt);
    const card = { evidence: "hypothesis", media: null, ...patch, _id: new Types.ObjectId(), title, updatedBy: new Types.ObjectId(user.id), createdAt: at, updatedAt: at };
    const saved = await Campaign.findOneAndUpdate(
      { _id: campaign._id, brand: campaign.brand, cardsAt: campaign.cardsAt, "cards.999": { $exists: false } },
      { $push: { cards: card, cardAudit: { $each: [{ user: user.id, who: user.email, userName: user.name, userRole: user.role, action: "campaign card created", target: String(card._id), detail: title, createdAt: at }], $slice: -1000 } }, $set: { cardsAt: at } },
      { new: true, runValidators: true, timestamps: false },
    ).lean();
    if (!saved) return bad("campaign cards changed; reload before adding", 409);
    return NextResponse.json(saved.cards.find(c => String(c._id) === String(card._id)), { status: 201 });
  });
}

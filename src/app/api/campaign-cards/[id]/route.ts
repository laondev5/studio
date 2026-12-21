import { NextResponse } from "next/server";
import { Campaign } from "@/lib/campaign-models";
import { withAuth, bad } from "@/lib/api";
import { currentAuth } from "@/lib/auth-context";
import { brandFilter } from "@/lib/auth";
import { readJson, timestamp, objectId } from "@/lib/validation";
import { CARD_KEYS, cardFields, scopedCampaign, validateEvidence, nextRevision } from "@/lib/campaigns";
type Ctx = { params: Promise<{ id: string }> };
export async function PATCH(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const cardId = objectId(id);
    const containing = await Campaign.findOne({ "cards._id": cardId, ...brandFilter("brand") }).select("_id").lean();
    if (!containing) return bad("no such card", 404);
    const { campaign } = await scopedCampaign(String(containing._id));
    const prior = campaign.cards.find(c => c._id.equals(cardId))!;
    const body = await readJson(req, [...CARD_KEYS, "expectedAt"], 150000);
    const expectedAt = timestamp(body.expectedAt);
    if (expectedAt.getTime() !== prior.updatedAt.getTime()) return bad("card changed; reload before saving", 409);
    const patch = await cardFields(body, campaign.brand);
    if (!Object.keys(patch).length) return bad("at least one editable field is required");
    validateEvidence({ ...prior, ...patch });
    const { user } = currentAuth();
    const at = nextRevision(campaign.cardsAt);
    const changed = { ...prior, ...patch, updatedBy: objectId(user.id), updatedAt: at };
    if (Buffer.byteLength(JSON.stringify(campaign.cards.map(c => c._id.equals(cardId) ? changed : c)), "utf8") > 8_000_000) return bad("campaign cards exceed the 8 MB budget", 413);
    const saved = await Campaign.findOneAndUpdate(
      { _id: campaign._id, brand: campaign.brand, cardsAt: campaign.cardsAt, cards: { $elemMatch: { _id: prior._id, updatedAt: expectedAt } } },
      { $set: { "cards.$": changed, cardsAt: at }, $push: { cardAudit: { $each: [{ user: user.id, who: user.email, userName: user.name, userRole: user.role, action: "campaign card updated", target: String(cardId), detail: Object.keys(patch).join(", "), createdAt: at }], $slice: -1000 } } },
      { new: true, runValidators: true, timestamps: false },
    ).lean();
    if (!saved) return bad("card changed; reload before saving", 409);
    return NextResponse.json(saved.cards.find(c => c._id.equals(cardId)));
  });
}

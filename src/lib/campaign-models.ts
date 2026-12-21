import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
export const CAMPAIGN_STATUSES = ["draft", "researching", "ready", "testing", "paused", "complete"] as const;
export const CARD_KINDS = ["research", "creative", "experiment"] as const;
const CardSchema = new Schema({
  kind: { type: String, enum: CARD_KINDS, required: true },
  title: { type: String, required: true },
  body: String, sourceURL: String, observedAt: String, rights: String,
  evidence: { type: String, enum: ["fact", "hypothesis"], default: "hypothesis" },
  hook: String, copy: String, cta: String,
  media: { type: Schema.Types.ObjectId, ref: "Media", default: null },
  hypothesis: String, variantA: String, variantB: String, metric: String,
  target: Number, actual: Number, resultNotes: String,
  updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  createdAt: { type: Date, required: true }, updatedAt: { type: Date, required: true },
});
const CampaignSchema = new Schema({
  brand: { type: Schema.Types.ObjectId, ref: "Brand", required: true, index: true },
  board: { type: Schema.Types.ObjectId, ref: "Board", required: true, unique: true },
  name: { type: String, required: true },
  status: { type: String, enum: CAMPAIGN_STATUSES, default: "draft" },
  objective: String, offer: String, audience: String, funnel: String,
  platforms: [String], start: String, end: String, budget: Number, currency: String,
  kpi: String, notes: String,
  cardsAt: { type: Date, default: () => new Date(0) },
  cards: [CardSchema],
  cardAudit: [{ user: { type: Schema.Types.ObjectId, ref: "User" }, who: String, userName: String, userRole: String, action: String, target: String, detail: String, createdAt: Date }],
  updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
}, { timestamps: true });
CampaignSchema.index({ "cards._id": 1 }, { sparse: true });
const CampaignReviewSchema = new Schema({
  brand: { type: Schema.Types.ObjectId, ref: "Brand", required: true, index: true },
  campaign: { type: Schema.Types.ObjectId, ref: "Campaign", required: true, index: true },
  user: { type: Schema.Types.ObjectId, ref: "User", required: true },
  userName: { type: String, required: true },
  decision: { type: String, enum: ["comment", "approve", "request-changes"], required: true },
  comment: { type: String, required: true },
  campaignAt: { type: Date, required: true },
  boardAt: { type: Date, required: true },
  cardsAt: { type: Date, required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });
export const Campaign: Model<InferSchemaType<typeof CampaignSchema>> = mongoose.models.Campaign || mongoose.model("Campaign", CampaignSchema);
export const CampaignReview: Model<InferSchemaType<typeof CampaignReviewSchema>> = mongoose.models.CampaignReview || mongoose.model("CampaignReview", CampaignReviewSchema);

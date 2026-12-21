import { Types } from "mongoose";
import { Board, Media } from "./models";
import { Campaign, CAMPAIGN_STATUSES, CARD_KINDS } from "./campaign-models";
import { brandFilter } from "./auth";
import { HttpError } from "./auth-context";
import { objectId, safeUrl, stringField } from "./validation";
export const ADS_PLATFORMS = ["Meta", "Facebook", "Instagram", "TikTok", "Google", "YouTube", "LinkedIn", "X"] as const;
export const CAMPAIGN_KEYS = ["name", "status", "objective", "offer", "audience", "funnel", "platforms", "start", "end", "budget", "currency", "kpi", "notes"];
export const CARD_KEYS = ["kind", "title", "body", "sourceURL", "observedAt", "rights", "evidence", "hook", "copy", "cta", "media", "hypothesis", "variantA", "variantB", "metric", "target", "actual", "resultNotes"];
function date(value: unknown, field: string) {
  const text = stringField(value, field, 10)!;
  if (text && (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(Date.parse(text)) || new Date(text).toISOString().slice(0, 10) !== text)) throw new HttpError(`${field} must be YYYY-MM-DD`);
  return text;
}
function nonnegative(value: unknown, field: string) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1e12) throw new HttpError(`${field} must be a number from 0 to 1000000000000`);
  return value;
}
export function campaignFields(body: Record<string, unknown>) {
  const patch: Record<string, unknown> = {};
  for (const key of ["name", "objective", "offer", "audience", "funnel", "kpi", "notes"]) if (key in body) patch[key] = stringField(body[key], key, key === "name" ? 200 : 20000, key === "name");
  if ("status" in body) {
    if (typeof body.status !== "string" || !(CAMPAIGN_STATUSES as readonly string[]).includes(body.status)) throw new HttpError("invalid campaign status");
    patch.status = body.status;
  }
  if ("platforms" in body) {
    if (!Array.isArray(body.platforms) || body.platforms.length > 8 || !body.platforms.every(p => typeof p === "string" && (ADS_PLATFORMS as readonly string[]).includes(p)) || new Set(body.platforms).size !== body.platforms.length) throw new HttpError("invalid Ads platforms");
    patch.platforms = body.platforms;
  }
  for (const key of ["start", "end"]) if (key in body) patch[key] = date(body[key], key);
  if ("budget" in body) patch.budget = body.budget === null ? null : nonnegative(body.budget, "budget");
  if ("currency" in body) {
    if (typeof body.currency !== "string" || (body.currency && !/^[A-Z]{3}$/.test(body.currency))) throw new HttpError("currency must be a three-letter uppercase code");
    patch.currency = body.currency;
  }
  return patch;
}
export function validateCampaignRange(value: { start?: unknown; end?: unknown; budget?: unknown; currency?: unknown }) {
  if (value.start && value.end && String(value.start) > String(value.end)) throw new HttpError("end date precedes start date");
  if (typeof value.budget === "number" && !value.currency) throw new HttpError("currency is required with a budget");
}
export async function cardFields(body: Record<string, unknown>, brand: Types.ObjectId) {
  const patch: Record<string, unknown> = {};
  for (const key of ["title", "body", "rights", "hook", "copy", "cta", "hypothesis", "variantA", "variantB", "metric", "resultNotes"]) if (key in body) patch[key] = stringField(body[key], key, key === "title" ? 200 : 20000, key === "title");
  if ("kind" in body) {
    if (typeof body.kind !== "string" || !(CARD_KINDS as readonly string[]).includes(body.kind)) throw new HttpError("invalid card kind");
    patch.kind = body.kind;
  }
  if ("evidence" in body) {
    if (body.evidence !== "fact" && body.evidence !== "hypothesis") throw new HttpError("evidence must be fact or hypothesis");
    patch.evidence = body.evidence;
  }
  if ("sourceURL" in body) patch.sourceURL = body.sourceURL === "" ? "" : safeUrl(body.sourceURL);
  if ("observedAt" in body) {
    const value = stringField(body.observedAt, "observedAt", 40)!;
    if (value && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value.replace(/Z$/, value.includes(".") ? "Z" : ".000Z"))) throw new HttpError("observedAt must be an ISO timestamp");
    patch.observedAt = value;
  }
  for (const key of ["target", "actual"]) if (key in body) patch[key] = body[key] === null ? null : nonnegative(body[key], key);
  if ("media" in body) {
    patch.media = body.media === null ? null : objectId(body.media);
    if (patch.media && !await Media.exists({ _id: patch.media, brand })) throw new HttpError("no such media for this brand", 404);
  }
  return patch;
}
export function validateEvidence(value: { evidence?: unknown; sourceURL?: unknown; observedAt?: unknown }) {
  if (value.evidence === "fact" && (!value.sourceURL || !value.observedAt)) throw new HttpError("facts require a source URL and observation date");
}
export async function scopedCampaign(id: string) {
  const campaign = await Campaign.findOne({ _id: objectId(id), ...brandFilter("brand") }).lean();
  if (!campaign) throw new HttpError("no such campaign", 404);
  const board = await Board.findOne({ _id: campaign.board, brand: campaign.brand, ...brandFilter("brand") }).select("_id updatedAt").lean();
  if (!board) throw new HttpError("campaign board is unavailable", 404);
  return { campaign, board };
}
export function nextRevision(prior: Date) { return new Date(Math.max(Date.now(), prior.getTime() + 1)); }

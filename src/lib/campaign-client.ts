// Client-only campaign contracts. Do not import the Mongoose models into a browser bundle.
import { card, text, type El } from "./board-elements";

export const CAMPAIGN_STATUSES = ["draft", "researching", "ready", "testing", "paused", "complete"] as const;
export const CARD_KINDS = ["research", "creative", "experiment"] as const;
export const ADS_PLATFORMS = ["Meta", "Facebook", "Instagram", "TikTok", "Google", "YouTube", "LinkedIn", "X"] as const;
export type CampaignStatus = typeof CAMPAIGN_STATUSES[number];
export type CardKind = typeof CARD_KINDS[number];
export type BrandSummary = { _id: string; name: string; slug: string; palette?: { accent?: string } };
export type Campaign = {
  _id: string; brand: string; board: string; name: string; status: CampaignStatus;
  objective?: string; offer?: string; audience?: string; funnel?: string; platforms?: string[];
  start?: string; end?: string; budget?: number | null; currency?: string; kpi?: string; notes?: string;
  createdAt: string; updatedAt: string;
};
export type CampaignCard = {
  _id: string; kind: CardKind; title: string; body?: string;
  sourceURL?: string; observedAt?: string; rights?: string; evidence: "fact" | "hypothesis";
  hook?: string; copy?: string; cta?: string; media?: string | null;
  hypothesis?: string; variantA?: string; variantB?: string; metric?: string;
  target?: number | null; actual?: number | null; resultNotes?: string;
  createdAt: string; updatedAt: string;
};
export type CampaignReview = {
  _id: string; userName: string; decision: "comment" | "approve" | "request-changes";
  comment: string; campaignAt: string; boardAt: string; cardsAt: string; createdAt: string;
};
export type CampaignPayload = {
  campaign: Campaign; brand: BrandSummary; cards: CampaignCard[]; reviews: CampaignReview[];
  board: { _id: string; updatedAt: string }; cardsAt: string;
};
export type MediaRow = { _id: string; name: string; mime: string; size: number; rights: string };
export type Scene = { elements: readonly El[]; appState: Record<string, unknown>; files: Record<string, any> };
export type BoardPayload = { board: Scene & { _id: string; updatedAt: string }; brand: BrandSummary };
export type CampaignDraft = {
  name: string; status: CampaignStatus; objective: string; offer: string; audience: string; funnel: string;
  platforms: string[]; start: string; end: string; budget: string; currency: string; kpi: string; notes: string;
};
export type CardDraft = {
  kind: CardKind; title: string; body: string; sourceURL: string; observedAt: string; rights: string;
  evidence: "fact" | "hypothesis"; hook: string; copy: string; cta: string; media: string;
  hypothesis: string; variantA: string; variantB: string; metric: string; target: string; actual: string; resultNotes: string;
};

export const label = (value: string) => value.replace(/-/g, " ").replace(/^./, (letter) => letter.toUpperCase());
export function displayDate(value?: string) {
  return value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : "Not recorded";
}
export function safeSource(value?: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
export function campaignDraft(value?: Campaign): CampaignDraft {
  return {
    name: value?.name || "", status: value?.status || "draft", objective: value?.objective || "",
    offer: value?.offer || "", audience: value?.audience || "", funnel: value?.funnel || "",
    platforms: [...(value?.platforms || [])], start: value?.start || "", end: value?.end || "",
    budget: value?.budget == null ? "" : String(value.budget), currency: value?.currency || "",
    kpi: value?.kpi || "", notes: value?.notes || "",
  };
}
function numberOrNull(value: string, field: string) {
  if (!value.trim()) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1e12) throw new Error(`${field} must be a number between 0 and 1,000,000,000,000.`);
  return number;
}
export function campaignBody(value: CampaignDraft) {
  if (!value.name.trim()) throw new Error("Give this campaign a name.");
  const budget = numberOrNull(value.budget, "Budget");
  const currency = value.currency.trim().toUpperCase();
  if (currency && !/^[A-Z]{3}$/.test(currency)) throw new Error("Use a three-letter currency code, such as NGN or USD.");
  if (budget !== null && !currency) throw new Error("A planned budget needs a currency code.");
  if (value.start && value.end && value.start > value.end) throw new Error("End date must not precede start date.");
  return { ...value, name: value.name.trim(), budget, currency };
}
export function cardDraft(value?: CampaignCard, kind: CardKind = "research"): CardDraft {
  return {
    kind: value?.kind || kind, title: value?.title || "", body: value?.body || "",
    sourceURL: value?.sourceURL || "", observedAt: value?.observedAt || "", rights: value?.rights || "",
    evidence: value?.evidence || "hypothesis", hook: value?.hook || "", copy: value?.copy || "", cta: value?.cta || "",
    media: value?.media || "", hypothesis: value?.hypothesis || "", variantA: value?.variantA || "", variantB: value?.variantB || "",
    metric: value?.metric || "", target: value?.target == null ? "" : String(value.target),
    actual: value?.actual == null ? "" : String(value.actual), resultNotes: value?.resultNotes || "",
  };
}
export function cardBody(value: CardDraft) {
  if (!value.title.trim()) throw new Error("Give this card a title.");
  const sourceURL = value.sourceURL.trim();
  if (sourceURL && !safeSource(sourceURL)) throw new Error("Source links must use HTTP or HTTPS without credentials.");
  let observedAt = value.observedAt.trim();
  if (observedAt) {
    if (!Number.isFinite(Date.parse(observedAt))) throw new Error("Use a valid observation date and time.");
    observedAt = new Date(observedAt).toISOString();
  }
  if (value.evidence === "fact" && (!sourceURL || !observedAt)) throw new Error("Facts require a source link and observation date.");
  return {
    ...value, title: value.title.trim(), sourceURL, observedAt, media: value.media || null,
    target: numberOrNull(value.target, "Planned target"), actual: numberOrNull(value.actual, "Actual result"),
  };
}
export function reviewIsStale(review: CampaignReview, data: CampaignPayload, boardAt: string) {
  return review.campaignAt !== data.campaign.updatedAt || review.boardAt !== boardAt || review.cardsAt !== data.cardsAt;
}

const STATE_KEYS = ["currentItemStrokeColor", "currentItemBackgroundColor", "currentItemRoughness", "currentItemStrokeWidth", "currentItemFontSize", "currentItemFontFamily"];
export function persistedState(state: Record<string, unknown> = {}) {
  return Object.fromEntries(STATE_KEYS.filter((key) => state[key] !== undefined).map((key) => [key, state[key]]));
}
export function preserveFiles(previous: Scene["files"], current: Scene["files"]) {
  const files = { ...previous };
  for (const [id, file] of Object.entries(current)) {
    const old = previous[id];
    files[id] = old && file && old.id === file.id && old.dataURL === file.dataURL && old.mimeType === file.mimeType ? old : file;
  }
  return files;
}
export function sceneSignature(scene: Scene) {
  return JSON.stringify({
    elements: scene.elements.map((element) => [element.id, element.version, element.versionNonce, element.isDeleted]),
    appState: persistedState(scene.appState), files: scene.files,
  });
}
export function placedCardId(element: El): string | null {
  const data = element.customData as { campaignCardId?: unknown } | undefined;
  return !element.isDeleted && element.type === "rectangle" && typeof data?.campaignCardId === "string" ? data.campaignCardId : null;
}
export function cardLabel(value: CampaignCard) {
  const detail = value.kind === "research" ? value.body : value.kind === "creative" ? value.hook || value.copy : value.hypothesis;
  const metric = value.kind === "experiment" ? [
    value.metric,
    value.target == null ? "" : `Planned: ${value.target}`,
    value.actual == null ? "" : `Actual: ${value.actual}`,
  ].filter(Boolean).join(" · ") : "";
  return [label(value.kind), value.title.slice(0, 120), detail?.slice(0, 220), metric].filter(Boolean).join("\n\n");
}
export function campaignElements(value: CampaignCard, x: number, y: number): [El, El] {
  const color = value.kind === "research" ? "#2194ff" : value.kind === "creative" ? "#8b5cf6" : "#14a886";
  const [box, boundText] = card(x, y, 300, 180, cardLabel(value), { strokeColor: color, backgroundColor: "transparent", roughness: 0 });
  box.customData = { campaignCardId: value._id, campaignCardAt: value.updatedAt };
  return [box, boundText];
}
// Refresh only this record's bound text; rectangle geometry, arrow bindings and all other scene edits survive.
export function refreshCardElements(elements: readonly El[], value: CampaignCard): El[] {
  const boxes = elements.filter((element) => placedCardId(element) === value._id);
  const byId = new Map(boxes.map((box) => [box.id, box]));
  const bump = (element: El) => ({ version: Number(element.version || 1) + 1, versionNonce: Math.floor(Math.random() * 1e9), updated: Date.now() });
  return elements.map((element) => {
    if (byId.has(element.id)) return { ...element, ...bump(element), customData: { ...(element.customData as object || {}), campaignCardId: value._id, campaignCardAt: value.updatedAt } };
    const box = byId.get(element.containerId);
    if (!box || element.isDeleted || element.type !== "text") return element;
    const width = Math.max(40, Number(box.width) - 32);
    let fontSize = 16;
    let next = text(0, 0, cardLabel(value), { width, fontSize, autoResize: false });
    while (Number(next.height) > Number(box.height) - 24 && fontSize > 9) next = text(0, 0, cardLabel(value), { width, fontSize: --fontSize, autoResize: false });
    return { ...element, ...bump(element), text: next.text, originalText: cardLabel(value), fontSize,
      fontFamily: 2, lineHeight: next.lineHeight, width: next.width, height: next.height, autoResize: false,
      x: Number(box.x) + 16, y: Number(box.y) + (Number(box.height) - Number(next.height)) / 2 };
  });
}
export function screenToScene(clientX: number, clientY: number, state: { zoom: { value: number }; scrollX: number; scrollY: number; offsetLeft: number; offsetTop: number }) {
  return { x: (clientX - state.offsetLeft) / state.zoom.value - state.scrollX,
    y: (clientY - state.offsetTop) / state.zoom.value - state.scrollY };
}
export function downloadJSON(value: unknown, filename: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

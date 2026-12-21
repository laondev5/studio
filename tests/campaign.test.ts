import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { Brand, Board, User, Media, Activity, Session } from "../src/lib/models";
import { Campaign, CampaignReview } from "../src/lib/campaign-models";
import { createSession, COOKIE } from "../src/lib/auth";
import { hashPassword } from "../src/lib/password";
import { db } from "../src/lib/db";
import * as campaigns from "../src/app/api/brands/[slug]/campaigns/route";
import * as campaign from "../src/app/api/campaigns/[id]/route";
import * as cards from "../src/app/api/campaigns/[id]/cards/route";
import * as card from "../src/app/api/campaign-cards/[id]/route";
import * as reviews from "../src/app/api/campaigns/[id]/reviews/route";
import * as media from "../src/app/api/brands/[slug]/media/route";
import * as mediaFile from "../src/app/api/media/[id]/route";
import * as boards from "../src/app/api/boards/[id]/route";
import * as activity from "../src/app/api/brands/[slug]/activity/route";

const origin = "http://localhost:3107";
let mongo: MongoMemoryServer;
let first: mongoose.Types.ObjectId;
let second: mongoose.Types.ObjectId;
let editor: { token: string; csrf: string; id: string };
let viewer: { token: string; csrf: string; id: string };
let other: { token: string; csrf: string; id: string };
let owner: { token: string; csrf: string; id: string };
function req(path: string, method = "GET", body?: unknown, actor = editor) {
  return new Request(origin + path, { method, headers: { cookie: `${COOKIE}=${actor.token}`, origin, "content-type": "application/json", "x-csrf-token": actor.csrf, "x-actor": "forged-owner" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const brandCtx = () => ({ params: Promise.resolve({ slug: "ads-fixture" }) });
async function json(result: Response | unknown, status: number) {
  assert.ok(result instanceof Response); const value = await result.json(); assert.equal(result.status, status, JSON.stringify(value)); return value;
}
before(async () => {
  process.env.STUDIO_ORIGIN = origin;
  mongo = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongo.getUri("campaign_tests");
  await db();
  const a = await Brand.create({ slug: "ads-fixture", name: "Ads fixture" });
  const b = await Brand.create({ slug: "other-fixture", name: "Other fixture" });
  first = a._id; second = b._id;
  const passwordHash = await hashPassword("Fixture-password-123");
  async function actor(email: string, role: "owner" | "editor" | "client-review", brands: mongoose.Types.ObjectId[]) {
    const user = await User.create({ name: email, email, role, brands, passwordHash });
    const value = await createSession(user); return { token: value.token, csrf: value.session.csrfToken, id: String(user._id) };
  }
  editor = await actor("editor@fixture.test", "editor", [first]);
  viewer = await actor("reviewer@fixture.test", "client-review", [first]);
  other = await actor("other@fixture.test", "editor", [second]);
  owner = await actor("owner@fixture.test", "owner", []);
});
after(async () => { await mongoose.disconnect(); if (mongo) await mongo.stop(); });

test("campaign creation, scoped reads, settings and optimistic conflicts", async () => {
  const created = await json(await campaigns.POST(req("/api/brands/ads-fixture/campaigns", "POST", { name: "Campaign fixture", objective: "Research", budget: 50, currency: "NGN" }), brandCtx()), 201);
  assert.equal(created.brand, String(first));
  const board = await Board.findById(created.board).lean(); assert.equal(board?.kind, "campaign");
  await json(await boards.DELETE(req(`/api/boards/${created.board}`, "DELETE", undefined, owner), ctx(created.board)), 409);
  assert.ok(await Board.exists({ _id: created.board }));
  await json(await campaign.GET(req(`/api/campaigns/${created._id}`, "GET", undefined, other), ctx(created._id)), 404);
  const data = await json(await campaign.GET(req(`/api/campaigns/${created._id}`), ctx(created._id)), 200);
  assert.equal(data.cards.length, 0); assert.equal(data.reviews.length, 0);
  const updated = await json(await campaign.PATCH(req(`/api/campaigns/${created._id}`, "PATCH", { expectedAt: created.updatedAt, audience: "Local audience" }), ctx(created._id)), 200);
  assert.equal(updated.audience, "Local audience"); assert.notEqual(updated.updatedAt, created.updatedAt);
  await json(await campaign.PATCH(req(`/api/campaigns/${created._id}`, "PATCH", { expectedAt: created.updatedAt, notes: "stale" }), ctx(created._id)), 409);
  await json(await campaign.PATCH(req(`/api/campaigns/${created._id}`, "PATCH", { expectedAt: updated.updatedAt, notes: "denied" }, viewer), ctx(created._id)), 403);
  await json(await campaigns.POST(req("/api/brands/ads-fixture/campaigns", "POST", { name: "Bad dates", start: "2026-12-20", end: "2026-12-01" }), brandCtx()), 400);
  await json(await campaigns.POST(req("/api/brands/ads-fixture/campaigns", "POST", { name: "Bad budget", budget: 10 }), brandCtx()), 400);
});

test("research provenance, creative media, experiments and immutable revision checks", async () => {
  const c = await Campaign.findOne({ name: "Campaign fixture" }).lean(); assert.ok(c);
  await json(await cards.POST(req(`/api/campaigns/${c._id}/cards`, "POST", { kind: "research", title: "Unsupported fact", evidence: "fact" }), ctx(String(c._id))), 400);
  await json(await cards.POST(req(`/api/campaigns/${c._id}/cards`, "POST", { kind: "research", title: "Unsafe URL", sourceURL: "javascript:alert(1)" }), ctx(String(c._id))), 400);
  const research = await json(await cards.POST(req(`/api/campaigns/${c._id}/cards`, "POST", { kind: "research", title: "Source observation", evidence: "fact", sourceURL: "https://example.com/reference", observedAt: "2026-12-21T10:00:00.000Z", rights: "Test-only provenance" }), ctx(String(c._id))), 201);
  const beforeAt = (await Campaign.findById(c._id).lean())!.cardsAt;
  const exp = await json(await cards.POST(req(`/api/campaigns/${c._id}/cards`, "POST", { kind: "experiment", title: "Hook test", hypothesis: "Compare two hooks", variantA: "A", variantB: "B", metric: "CTR", target: 2 }), ctx(String(c._id))), 201);
  assert.equal(exp.actual, undefined);
  const afterAt = (await Campaign.findById(c._id).lean())!.cardsAt; assert.ok(afterAt.getTime() > beforeAt.getTime());
  const result = await json(await card.PATCH(req(`/api/campaign-cards/${exp._id}`, "PATCH", { expectedAt: exp.updatedAt, actual: 1.5, resultNotes: "Fixture measurement" }), ctx(exp._id)), 200);
  assert.equal(result.actual, 1.5);
  const events = await json(await activity.GET(req("/api/brands/ads-fixture/activity"), brandCtx()), 200);
  assert.ok(events.some((event: { action: string; target: string; user: string }) => event.action === "campaign card updated" && event.target === exp._id && event.user === editor.id));
  await json(await card.PATCH(req(`/api/campaign-cards/${exp._id}`, "PATCH", { expectedAt: exp.updatedAt, actual: 999 }), ctx(exp._id)), 409);
  await json(await card.PATCH(req(`/api/campaign-cards/${research._id}`, "PATCH", { expectedAt: research.updatedAt, title: "IDOR" }, other), ctx(research._id)), 404);
  const m = await Media.create({ brand: second, name: "private", mime: "image/png", size: 12, data: Buffer.alloc(12), rights: "fixture", createdBy: other.id });
  await json(await cards.POST(req(`/api/campaigns/${c._id}/cards`, "POST", { kind: "creative", title: "Cross-brand image", media: String(m._id) }), ctx(String(c._id))), 404);
});

test("client-review comments are pinned and become stale after changes", async () => {
  const c = await Campaign.findOne({ name: "Campaign fixture" }).lean(); assert.ok(c);
  const data = await json(await campaign.GET(req(`/api/campaigns/${c._id}`, "GET", undefined, viewer), ctx(String(c._id))), 200);
  const review = await json(await reviews.POST(req(`/api/campaigns/${c._id}/reviews`, "POST", { decision: "approve", comment: "Fixture approval", campaignAt: data.campaign.updatedAt, boardAt: data.board.updatedAt, cardsAt: data.cardsAt }, viewer), ctx(String(c._id))), 201);
  assert.equal(review.user, viewer.id);
  assert.equal((await Campaign.findById(c._id).lean())!.status, "draft");
  const record = (await Campaign.findById(c._id).lean())!.cards[0]; assert.ok(record);
  await json(await card.PATCH(req(`/api/campaign-cards/${record._id}`, "PATCH", { expectedAt: record.updatedAt.toISOString(), body: "Updated observation" }), ctx(String(record._id))), 200);
  await json(await reviews.POST(req(`/api/campaigns/${c._id}/reviews`, "POST", { decision: "approve", comment: "Stale approval", campaignAt: data.campaign.updatedAt, boardAt: data.board.updatedAt, cardsAt: data.cardsAt }, viewer), ctx(String(c._id))), 409);
  await json(await reviews.POST(req(`/api/campaigns/${c._id}/reviews`, "POST", { decision: "comment", comment: "Cross-brand" }, other), ctx(String(c._id))), 404);
  const audit = await Activity.findOne({ action: "campaign review: approve" }).lean(); assert.equal(String(audit!.user), viewer.id); assert.notEqual(audit!.who, "forged-owner");
  assert.equal(await CampaignReview.countDocuments({ campaign: c._id }), 1);
});

test("private raster upload, serving, brand isolation and scene references", async () => {
  const dataURL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jY5kAAAAASUVORK5CYII=";
  const uploaded = await json(await media.POST(req("/api/brands/ads-fixture/media", "POST", { name: "Fixture.png", dataURL, rights: "Test fixture only" }), brandCtx()), 201);
  const response = await mediaFile.GET(req(`/api/media/${uploaded._id}`), ctx(uploaded._id)); assert.ok(response instanceof Response); assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "private, no-store"); assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(dataURL.split(",")[1], "base64"));
  await json(await mediaFile.GET(req(`/api/media/${uploaded._id}`, "GET", undefined, other), ctx(uploaded._id)), 404);
  await json(await media.POST(req("/api/brands/ads-fixture/media", "POST", { name: "Fixture", dataURL, rights: "fixture" }, viewer), brandCtx()), 403);
  await json(await media.POST(req("/api/brands/ads-fixture/media", "POST", { name: "Fake", dataURL: "data:image/png;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==", rights: "fixture" }), brandCtx()), 400);
  const c = await Campaign.findOne({ name: "Campaign fixture" }).lean(); assert.ok(c); const board = await Board.findById(c.board).lean(); assert.ok(board);
  await json(await boards.PUT(req(`/api/boards/${board._id}`, "PUT", { expectedAt: board.updatedAt.toISOString(), elements: [], files: { screenshot: { id: "screenshot", dataURL: `/api/media/${uploaded._id}`, mimeType: "image/png", created: Date.now() } } }), ctx(String(board._id))), 200);
});

test("large unchanged legacy board files remain saveable", async () => {
  const files = { legacy: { id: "legacy", mimeType: "text/html", dataURL: "x".repeat(4_050_000) } };
  const board = await Board.create({ brand: first, name: "Legacy fixture", elements: [], files });
  await json(await boards.PUT(req(`/api/boards/${board._id}`, "PUT", { expectedAt: board.updatedAt.toISOString(), elements: [], files }), ctx(String(board._id))), 200);
  const saved = await Board.findById(board._id).lean(); assert.deepEqual(saved!.files, files);
});

test("concurrent card creation cannot exceed the visible card cap", async () => {
  const board = await Board.create({ brand: first, name: "Capacity fixture", kind: "campaign" });
  const at = new Date(0);
  const existing = Array.from({ length: 999 }, (_, index) => ({ kind: "research", title: `Card ${index}`, updatedBy: editor.id, createdAt: at, updatedAt: at }));
  const c = await Campaign.create({ board: board._id, brand: first, name: "Capacity fixture", updatedBy: editor.id, cards: existing });
  const id = String(c._id);
  const results = await Promise.all(["A", "B"].map(title => cards.POST(req(`/api/campaigns/${id}/cards`, "POST", { kind: "research", title }), ctx(id))));
  const statuses = results.map(result => { assert.ok(result instanceof Response); return result.status; });
  assert.equal(statuses.filter(status => status === 201).length, 1);
  assert.ok(statuses.every(status => [201, 400, 409].includes(status)));
  const snapshot = await json(await campaign.GET(req(`/api/campaigns/${id}`), ctx(id)), 200);
  assert.equal(snapshot.cards.length, 1000);
  assert.equal(snapshot.cards.at(-1).updatedAt, snapshot.cardsAt);
  const saved = await Campaign.findById(c._id).lean();
  assert.equal(saved?.cardAudit.length, 1);
});

test("revocation while a mutation body is suspended cannot commit", { timeout: 10000 }, async () => {
  const c = await Campaign.findOne({ name: "Campaign fixture" }).lean(); assert.ok(c);
  const sourceUser = await User.findById(editor.id).lean(); assert.ok(sourceUser);
  const issued = await createSession(sourceUser);
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let started = false;
  let bodyRead!: () => void;
  const suspended = new Promise<void>(resolve => { bodyRead = resolve; });
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(value) { controller = value; },
    pull(value) { if (!started) { started = true; value.enqueue(encoder.encode('{"expectedAt":')); } else bodyRead(); },
  });
  const request = new Request(`${origin}/api/campaigns/${c._id}`, { method: "PATCH", headers: { cookie: `${COOKIE}=${issued.token}`, origin, "content-type": "application/json", "x-csrf-token": issued.session.csrfToken }, body: stream, duplex: "half" } as RequestInit);
  const pending = campaign.PATCH(request, ctx(String(c._id)));
  await suspended;
  await Session.deleteOne({ _id: issued.session._id });
  controller.enqueue(encoder.encode(`${JSON.stringify(c.updatedAt.toISOString())},"notes":"revoked write"}`)); controller.close();
  await json(await pending, 401);
  assert.notEqual((await Campaign.findById(c._id).lean())!.notes, "revoked write");
});

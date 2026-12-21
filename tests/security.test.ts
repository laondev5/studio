// Run from studio: node --import tsx --test tests/security.test.ts
// Or: tsx --tsconfig tsconfig.json --test tests/security.test.ts
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

const ORIGIN = "http://localhost:3107";
const PASSWORD = "ThrowawaySecurityPasswordOnly";
const NEW_PASSWORD = "AnotherThrowawayPasswordOnly";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");
const DATA_URL = `data:image/png;base64,${PNG.toString("base64")}`;
const DATABASE = `studio_security_${randomBytes(8).toString("hex")}`;
// Do not load dotenv, Next's environment loader, or any workspace DB configuration.
Object.assign(process.env, { NODE_ENV: "test", STUDIO_ORIGIN: ORIGIN, MONGODB_URI: "mongodb://127.0.0.1:1/security_not_started" });

let memory: MongoMemoryServer | undefined;
let memoryUri: string;
let models: typeof import("../src/lib/models");
let auth: typeof import("../src/lib/auth");
let passwordHash: string;
let routes: {
  login: typeof import("../src/app/api/auth/login/route");
  session: typeof import("../src/app/api/auth/session/route");
  logout: typeof import("../src/app/api/auth/logout/route");
  password: typeof import("../src/app/api/auth/password/route");
  users: typeof import("../src/app/api/users/route");
  user: typeof import("../src/app/api/users/[id]/route");
  brands: typeof import("../src/app/api/brands/route");
  brand: typeof import("../src/app/api/brands/[slug]/route");
  videos: typeof import("../src/app/api/brands/[slug]/videos/route");
  video: typeof import("../src/app/api/videos/[id]/route");
  boards: typeof import("../src/app/api/brands/[slug]/boards/route");
  board: typeof import("../src/app/api/boards/[id]/route");
  meta: typeof import("../src/app/api/boards/[id]/meta/route");
  seed: typeof import("../src/app/api/boards/[id]/seed/route");
  push: typeof import("../src/app/api/boards/[id]/push/route");
  setup: typeof import("../src/app/api/brands/[slug]/setup/route");
  activity: typeof import("../src/app/api/brands/[slug]/activity/route");
  export: typeof import("../src/app/api/brands/[slug]/export/route");
  import: typeof import("../src/app/api/brands/[slug]/import/route");
  mediaList: typeof import("../src/app/api/brands/[slug]/media/route");
  media: typeof import("../src/app/api/media/[id]/route");
};
type Role = "owner" | "editor" | "client-review";
type Credential = { cookie: string; csrf: string; id: string; email: string; role: Role };
type BrandFixture = { id: string; slug: string; videoId: string; code: string; boardId: string; mediaId: string; at: string };
let accounts: Record<Role, Credential>;
let brands: BrandFixture[];
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });
const slugCtx = (slug: string) => ({ params: Promise.resolve({ slug }) });

function assertIsolated() {
  assert.ok(memory && memoryUri, "Memory server must exist before DB access");
  assert.equal(process.env.MONGODB_URI, memoryUri, "Refuse to use any non-fixture URI");
  assert.equal(mongoose.connection.name, DATABASE, "Refuse to reset a non-fixture database");
  assert.equal(mongoose.connection.port, memory.instanceInfo!.port);
  assert.equal(mongoose.connection.host, "127.0.0.1");
}

before(async () => {
  assert.equal(mongoose.connection.readyState, 0, "Do not reuse an existing database connection");
  assert.ok(!(globalThis as { _mongo?: unknown })._mongo, "Do not reuse a cached application connection");
  memory = await MongoMemoryServer.create({ instance: { dbName: DATABASE, ip: "127.0.0.1" } });
  memoryUri = memory.getUri(DATABASE);
  process.env.MONGODB_URI = memoryUri;
  // Import actual Next route functions only after overriding the DB URI.
  models = await import("../src/lib/models");
  auth = await import("../src/lib/auth");
  const { db } = await import("../src/lib/db");
  await db();
  assertIsolated();
  await Promise.all([models.Brand, models.Video, models.Board, models.Activity, models.Media, models.User, models.Session, models.LoginAttempt].map(model => model.init()));
  const { hashPassword } = await import("../src/lib/password");
  passwordHash = await hashPassword(PASSWORD);
  routes = {
    login: await import("../src/app/api/auth/login/route"),
    session: await import("../src/app/api/auth/session/route"),
    logout: await import("../src/app/api/auth/logout/route"),
    password: await import("../src/app/api/auth/password/route"),
    users: await import("../src/app/api/users/route"),
    user: await import("../src/app/api/users/[id]/route"),
    brands: await import("../src/app/api/brands/route"),
    brand: await import("../src/app/api/brands/[slug]/route"),
    videos: await import("../src/app/api/brands/[slug]/videos/route"),
    video: await import("../src/app/api/videos/[id]/route"),
    boards: await import("../src/app/api/brands/[slug]/boards/route"),
    board: await import("../src/app/api/boards/[id]/route"),
    meta: await import("../src/app/api/boards/[id]/meta/route"),
    seed: await import("../src/app/api/boards/[id]/seed/route"),
    push: await import("../src/app/api/boards/[id]/push/route"),
    setup: await import("../src/app/api/brands/[slug]/setup/route"),
    activity: await import("../src/app/api/brands/[slug]/activity/route"),
    export: await import("../src/app/api/brands/[slug]/export/route"),
    import: await import("../src/app/api/brands/[slug]/import/route"),
    mediaList: await import("../src/app/api/brands/[slug]/media/route"),
    media: await import("../src/app/api/media/[id]/route"),
  };
}, { timeout: 180_000 });

after(async () => {
  // Never drop a DB here; MongoMemoryServer owns and removes its temporary storage.
  try { if (memoryUri && mongoose.connection.readyState !== 0) { assertIsolated(); await mongoose.disconnect(); } }
  finally { await memory?.stop(); }
});

beforeEach(async () => {
  assertIsolated();
  Object.assign(process.env, { NODE_ENV: "test", STUDIO_ORIGIN: ORIGIN });
  await Promise.all([models.Brand, models.Video, models.Board, models.Activity, models.Media, models.User, models.Session, models.LoginAttempt].map(model => model.collection.deleteMany({})));
  const brandDocs = await models.Brand.create(["alpha", "beta", "hidden"].map(slug => ({
    slug: `fixture-${slug}`, name: `Fixture ${slug}`, kind: "internal" as const,
    pillars: [{ id: "proof", name: "Proof", color: "#2194FF" }],
    setup: [{ id: "rights", label: "Confirm rights", done: false }],
  })));
  const userDocs = await models.User.create([
    { email: "owner@security.invalid", name: "Fixture Owner", role: "owner", brands: [], passwordHash },
    { email: "editor@security.invalid", name: "Fixture Editor", role: "editor", brands: [brandDocs[0]._id], passwordHash },
    { email: "review@security.invalid", name: "Fixture Reviewer", role: "client-review", brands: [brandDocs[1]._id], passwordHash },
  ]);
  accounts = {} as Record<Role, Credential>;
  for (const user of userDocs) {
    const session = await auth.createSession(user);
    accounts[user.role] = { cookie: `${auth.COOKIE}=${session.token}`, csrf: session.session.csrfToken, id: String(user._id), email: user.email, role: user.role };
  }
  brands = [];
  for (let i = 0; i < brandDocs.length; i++) {
    const brand = brandDocs[i];
    const video = await models.Video.create({ brand: brand._id, code: `FIX-${i + 1}`, title: `Video ${brand.slug}`, month: "2027-01", date: "2027-01-05", pillar: "proof", script: [{ t: "0–3", screen: "Fixture proof", motion: "Fade", audio: "None" }] });
    const board = await models.Board.create({ brand: brand._id, video: video._id, name: `Board ${brand.slug}`, kind: "storyboard", appState: { theme: "light" }, files: { raster: { id: "raster", dataURL: DATA_URL, mimeType: "image/png", created: 1 } }, elements: [
      { id: "card", type: "rectangle", x: 0, y: 0, width: 200, height: 100, boundElements: [{ id: "label", type: "text" }] },
      { id: "label", type: "text", x: 10, y: 10, text: "0–3\nFixture proof", containerId: "card" },
    ] });
    await models.Video.updateOne({ _id: video._id }, { $set: { board: board._id } });
    const media = await models.Media.create({ brand: brand._id, name: "Fixture raster", mime: "image/png", data: PNG, size: PNG.length, rights: "Self-contained throwaway test raster", createdBy: userDocs[0]._id });
    await models.Activity.create({ brand: brand._id, user: userDocs[0]._id, who: userDocs[0].email, userName: userDocs[0].name, userRole: "owner", action: "fixture", target: video.code });
    brands.push({ id: String(brand._id), slug: brand.slug, videoId: String(video._id), code: video.code, boardId: String(board._id), mediaId: String(media._id), at: board.updatedAt.toISOString() });
  }
});

function request(path: string, method = "GET", credential?: Credential, body?: unknown, headers: Record<string, string | null> = {}, raw?: string) {
  const h = new Headers();
  if (credential) h.set("cookie", credential.cookie);
  if (!["GET", "HEAD"].includes(method)) {
    h.set("origin", ORIGIN);
    h.set("content-type", "application/json");
    if (credential) h.set("x-csrf-token", credential.csrf);
  }
  for (const [key, value] of Object.entries(headers)) { if (value === null) h.delete(key); else h.set(key, value); }
  return new Request(`${ORIGIN}${path}`, { method, headers: h, ...(raw !== undefined || body !== undefined ? { body: raw ?? JSON.stringify(body) } : {}) });
}
async function expectStatus(response: Response, expected: number, label: string) {
  const text = await response.clone().text();
  assert.equal(response.status, expected, `${label}: expected ${expected}, received ${response.status}; ${text.slice(0, 1000)}`);
  return response;
}
async function snapshot() {
  assertIsolated();
  const result: Record<string, unknown> = {};
  for (const model of [models.Brand, models.Video, models.Board, models.Media, models.User, models.Session, models.Activity]) {
    result[model.modelName] = await model.collection.find({}).sort({ _id: 1 }).toArray();
  }
  return JSON.stringify(result);
}
async function login(email = accounts.owner.email, password = PASSWORD, headers: Record<string, string | null> = {}) {
  return routes.login.POST(request("/api/auth/login", "POST", undefined, { email, password }, headers));
}
async function signedIn(role: Role) {
  const response = await expectStatus(await login(accounts[role].email), 200, `login ${role}`);
  const data = await response.json();
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  return { ...accounts[role], cookie, csrf: data.csrfToken as string };
}

type ReadCase = { name: string; path: string; invoke: (req: Request) => Promise<Response>; verify: (response: Response) => Promise<void> };
function reads(b: BrandFixture): ReadCase[] {
  const list = (field: string, expected: string) => async (response: Response) => {
    const rows = await response.json(); assert.equal(rows.length, 1); assert.equal(String(rows[0][field]), expected);
  };
  return [
    { name: "brand detail", path: `/api/brands/${b.slug}`, invoke: req => routes.brand.GET(req, slugCtx(b.slug)), verify: async res => { const data = await res.json(); assert.equal(data.brand._id, b.id); assert.deepEqual(data.videos.map((v: { _id: string }) => v._id), [b.videoId]); assert.deepEqual(data.boards.map((v: { _id: string }) => v._id), [b.boardId]); } },
    { name: "video list", path: `/api/brands/${b.slug}/videos`, invoke: req => routes.videos.GET(req, slugCtx(b.slug)), verify: list("_id", b.videoId) },
    { name: "video list month", path: `/api/brands/${b.slug}/videos?month=2027-01`, invoke: req => routes.videos.GET(req, slugCtx(b.slug)), verify: list("_id", b.videoId) },
    { name: "video ID", path: `/api/videos/${b.videoId}`, invoke: req => routes.video.GET(req, idCtx(b.videoId)), verify: async res => assert.equal((await res.json()).brand, b.id) },
    { name: "video code", path: `/api/videos/${b.code}`, invoke: req => routes.video.GET(req, idCtx(b.code)), verify: async res => assert.equal((await res.json())._id, b.videoId) },
    { name: "board list", path: `/api/brands/${b.slug}/boards`, invoke: req => routes.boards.GET(req, slugCtx(b.slug)), verify: list("_id", b.boardId) },
    { name: "board detail and populated video", path: `/api/boards/${b.boardId}`, invoke: req => routes.board.GET(req, idCtx(b.boardId)), verify: async res => { const data = await res.json(); assert.equal(data.brand._id, b.id); assert.equal(data.board._id, b.boardId); assert.equal(data.video._id, b.videoId); assert.equal(data.board.video._id, b.videoId); assert.deepEqual(data.videos.map((v: { _id: string }) => v._id), [b.videoId]); } },
    { name: "board meta", path: `/api/boards/${b.boardId}/meta`, invoke: req => routes.meta.GET(req, idCtx(b.boardId)), verify: async res => assert.equal((await res.json()).name, `Board ${b.slug}`) },
    { name: "setup", path: `/api/brands/${b.slug}/setup`, invoke: req => routes.setup.GET(req, slugCtx(b.slug)), verify: list("id", "rights") },
    { name: "activity", path: `/api/brands/${b.slug}/activity`, invoke: req => routes.activity.GET(req, slugCtx(b.slug)), verify: list("brand", b.id) },
    { name: "CSV export", path: `/api/brands/${b.slug}/export`, invoke: req => routes.export.GET(req, slugCtx(b.slug)), verify: async res => { const csv = await res.text(); assert.ok(csv.includes(b.code)); for (const other of brands.filter(other => other.id !== b.id)) assert.ok(!csv.includes(other.code)); } },
    { name: "media list", path: `/api/brands/${b.slug}/media`, invoke: req => routes.mediaList.GET(req, slugCtx(b.slug)), verify: async res => { const data = await res.json(); assert.equal(data.length, 1); assert.equal(data[0]._id, b.mediaId); assert.ok(!("data" in data[0])); } },
    { name: "media bytes", path: `/api/media/${b.mediaId}`, invoke: req => routes.media.GET(req, idCtx(b.mediaId)), verify: async res => { assert.equal(res.headers.get("content-type"), "image/png"); assert.equal(res.headers.get("x-content-type-options"), "nosniff"); assert.match(res.headers.get("content-security-policy")!, /sandbox/); const bytes = Buffer.from(await res.arrayBuffer()); assert.equal(bytes.length, PNG.length, `GET /api/media/${b.mediaId} must return the stored raster, not an empty response`); assert.deepEqual(bytes, PNG); } },
  ];
}

type Mutation = { name: string; path: string; method: string; body: Record<string, unknown>; invoke: (req: Request) => Promise<Response>; ownerOnly?: boolean; success?: number; account?: boolean; readsJson?: boolean };
function mutations(b = brands[0]): Mutation[] {
  return [
    { name: "brand create", path: "/api/brands", method: "POST", body: { slug: "new-fixture", name: "New fixture", kind: "internal" }, invoke: req => routes.brands.POST(req), ownerOnly: true, success: 201 },
    { name: "brand patch", path: `/api/brands/${b.slug}`, method: "PATCH", body: { notes: "Fixture note" }, invoke: req => routes.brand.PATCH(req, slugCtx(b.slug)) },
    { name: "video create", path: `/api/brands/${b.slug}/videos`, method: "POST", body: { code: "NEW-FIXTURE", title: "New fixture video", board: b.boardId }, invoke: req => routes.videos.POST(req, slugCtx(b.slug)), success: 201 },
    { name: "video patch", path: `/api/videos/${b.videoId}`, method: "PATCH", body: { notes: "Fixture note" }, invoke: req => routes.video.PATCH(req, idCtx(b.videoId)) },
    { name: "video delete", path: `/api/videos/${b.videoId}`, method: "DELETE", body: {}, invoke: req => routes.video.DELETE(req, idCtx(b.videoId)), ownerOnly: true, readsJson: false },
    { name: "board create", path: `/api/brands/${b.slug}/boards`, method: "POST", body: { name: "New fixture board", video: b.videoId }, invoke: req => routes.boards.POST(req, slugCtx(b.slug)), success: 201 },
    { name: "board put", path: `/api/boards/${b.boardId}`, method: "PUT", body: { elements: [], expectedAt: b.at }, invoke: req => routes.board.PUT(req, idCtx(b.boardId)) },
    { name: "board beacon POST", path: `/api/boards/${b.boardId}`, method: "POST", body: { elements: [], expectedAt: b.at }, invoke: req => routes.board.POST(req, idCtx(b.boardId)) },
    { name: "board patch", path: `/api/boards/${b.boardId}`, method: "PATCH", body: { name: "Renamed fixture" }, invoke: req => routes.board.PATCH(req, idCtx(b.boardId)) },
    { name: "board delete", path: `/api/boards/${b.boardId}`, method: "DELETE", body: {}, invoke: req => routes.board.DELETE(req, idCtx(b.boardId)), ownerOnly: true, readsJson: false },
    { name: "board seed", path: `/api/boards/${b.boardId}/seed`, method: "POST", body: { video: b.code, replace: true, expectedAt: b.at }, invoke: req => routes.seed.POST(req, idCtx(b.boardId)) },
    { name: "board push", path: `/api/boards/${b.boardId}/push`, method: "POST", body: { mode: "notes" }, invoke: req => routes.push.POST(req, idCtx(b.boardId)) },
    { name: "setup", path: `/api/brands/${b.slug}/setup`, method: "POST", body: { id: "rights", done: true }, invoke: req => routes.setup.POST(req, slugCtx(b.slug)) },
    { name: "calendar import", path: `/api/brands/${b.slug}/import`, method: "POST", body: { slug: b.slug, client: "Fixture import", videos: [{ id: "IMPORT-FIX", title: "Imported fixture" }] }, invoke: req => routes.import.POST(req, slugCtx(b.slug)), ownerOnly: true },
    { name: "media upload", path: `/api/brands/${b.slug}/media`, method: "POST", body: { name: "Fixture raster", rights: "Throwaway test image", dataURL: DATA_URL }, invoke: req => routes.mediaList.POST(req, slugCtx(b.slug)), success: 201 },
    { name: "account create", path: "/api/users", method: "POST", body: { name: "New Fixture", email: "new@security.invalid", password: PASSWORD, role: "editor", brands: [b.slug] }, invoke: req => routes.users.POST(req), ownerOnly: true },
    { name: "account patch", path: `/api/users/${accounts.editor.id}`, method: "PATCH", body: { name: "Renamed Editor" }, invoke: req => routes.user.PATCH(req, idCtx(accounts.editor.id)), ownerOnly: true },
    { name: "password change", path: "/api/auth/password", method: "POST", body: { currentPassword: PASSWORD, password: NEW_PASSWORD }, invoke: req => routes.password.POST(req), account: true },
    { name: "logout", path: "/api/auth/logout", method: "POST", body: {}, invoke: req => routes.logout.POST(req), account: true },
  ];
}

// Authentication: no mocks, real scrypt, database sessions, and cookie serialization.
for (const role of ["owner", "editor", "client-review"] as const) {
  test(`sign-in and session: ${role}`, async () => {
    const response = await expectStatus(await login(accounts[role].email.toUpperCase()), 200, "sign-in");
    const cookie = response.headers.get("set-cookie")!;
    assert.match(cookie, /^studio_session=[a-f\d]{64};/);
    assert.match(cookie, /; Path=\//i); assert.match(cookie, /; HttpOnly/i); assert.match(cookie, /; SameSite=Strict/i); assert.match(cookie, /; Expires=/i);
    assert.doesNotMatch(cookie, /; Secure/i, "HTTP preview must work in test/development");
    assert.match(response.headers.get("cache-control")!, /no-store/);
    const data = await response.json();
    assert.equal(data.user.id, accounts[role].id); assert.equal(data.user.role, role);
    assert.match(data.csrfToken, /^[a-f\d]{64}$/);
    assert.ok(!("passwordHash" in data.user)); assert.ok(!("authVersion" in data.user));
    const token = cookie.split(";")[0].split("=")[1];
    const saved = await models.Session.findOne({ tokenHash: auth.digest(token) }).lean();
    assert.ok(saved); assert.notEqual(saved.tokenHash, token); assert.equal(saved.csrfToken, data.csrfToken);
    assert.ok(saved.expiresAt.getTime() > Date.now() + 6 * 86400_000);
    const session = await expectStatus(await routes.session.GET(request("/api/auth/session", "GET", { ...accounts[role], cookie: cookie.split(";")[0] })), 200, "session");
    assert.deepEqual(await session.json(), data); assert.match(session.headers.get("cache-control")!, /no-store/); assert.equal(session.headers.get("vary"), "Cookie");
  });
}

test("production session cookie is Secure, HttpOnly and Strict", async () => {
  Object.assign(process.env, { NODE_ENV: "production" });
  try { const response = await expectStatus(await login(), 200, "production sign-in"); assert.match(response.headers.get("set-cookie")!, /; Secure/i); assert.match(response.headers.get("set-cookie")!, /; HttpOnly/i); assert.match(response.headers.get("set-cookie")!, /; SameSite=Strict/i); }
  finally { Object.assign(process.env, { NODE_ENV: "test" }); }
});

for (const scenario of ["expired", "revoked", "version", "inactive"] as const) {
  test(`session rejects ${scenario} credentials`, async () => {
    const credential = accounts.editor;
    if (scenario === "expired") await models.Session.updateMany({ user: credential.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    if (scenario === "revoked") await models.Session.deleteMany({ user: credential.id });
    if (scenario === "version") await models.User.updateOne({ _id: credential.id }, { $inc: { authVersion: 1 } });
    if (scenario === "inactive") await models.User.updateOne({ _id: credential.id }, { $set: { active: false } });
    await expectStatus(await routes.session.GET(request("/api/auth/session", "GET", credential)), 401, scenario);
    await expectStatus(await routes.brands.GET(request("/api/brands", "GET", credential)), 401, `${scenario} brand read`);
    await expectStatus(await routes.video.PATCH(request(`/api/videos/${brands[0].videoId}`, "PATCH", credential, { notes: "Not allowed" }), idCtx(brands[0].videoId)), 401, `${scenario} write`);
  });
}

test("malformed, forged and duplicate session cookies are rejected", async () => {
  for (const cookie of ["", "studio_session=broken", `studio_session=${"a".repeat(64)}`, `${accounts.owner.cookie}; ${accounts.owner.cookie}`, "other=unrelated"]) {
    await expectStatus(await routes.session.GET(request("/api/auth/session", "GET", undefined, undefined, { cookie })), 401, `cookie ${cookie.slice(0, 24)}`);
  }
});

test("invalid credentials are indistinguishable, inactive accounts cannot sign in", async () => {
  const wrong = await expectStatus(await login(accounts.editor.email, "WrongThrowawayPassword"), 401, "wrong password");
  const unknown = await expectStatus(await login("missing@security.invalid"), 401, "unknown user");
  assert.deepEqual(await wrong.json(), await unknown.json());
  assert.equal(wrong.headers.get("set-cookie"), null);
  await models.User.updateOne({ _id: accounts.editor.id }, { $set: { active: false } });
  await expectStatus(await login(accounts.editor.email), 401, "inactive user");
});

test("login account rate limit allows 15 attempts per 900-second window, then rejects", async () => {
  await models.LoginAttempt.deleteMany({});
  // Freeze only the wall-clock used for the bucket; do not wait or mock MongoDB.
  const now = Date.now;
  Date.now = () => 1_800_000_000_000;
  try {
    for (let attempt = 1; attempt <= 15; attempt++) await expectStatus(await login("limited@security.invalid", "WrongThrowawayPassword"), 401, `attempt ${attempt}`);
    await expectStatus(await login("limited@security.invalid", "WrongThrowawayPassword"), 429, "attempt 16");
    Date.now = () => 1_800_000_900_000;
    await expectStatus(await login("limited@security.invalid", "WrongThrowawayPassword"), 401, "next window");
  } finally { Date.now = now; }
});

test("login validates origin independently of CSRF", async () => {
  const refusedOrigins: Record<string, string | null>[] = [{ origin: null }, { origin: "https://attacker.invalid" }, { origin: "http://localhost:3000" }, { "sec-fetch-site": "cross-site" }];
  for (const headers of refusedOrigins) {
    await expectStatus(await login(accounts.owner.email, PASSWORD, headers), 403, `login origin ${JSON.stringify(headers)}`);
  }
  Object.assign(process.env, { NODE_ENV: "production" }); delete process.env.STUDIO_ORIGIN;
  try { await expectStatus(await login(), 503, "production origin is mandatory"); }
  finally { Object.assign(process.env, { NODE_ENV: "test", STUDIO_ORIGIN: ORIGIN }); }
});

test("every known brand/video/board/media read requires a session", async () => {
  for (const endpoint of reads(brands[0])) await expectStatus(await endpoint.invoke(request(endpoint.path)), 401, endpoint.name);
  await expectStatus(await routes.brands.GET(request("/api/brands")), 401, "brand collection");
  await expectStatus(await routes.users.GET(request("/api/users")), 401, "users");
});

for (const role of ["owner", "editor", "client-review"] as const) {
  test(`${role}: brand collection filters memberships and counts`, async () => {
    const response = await expectStatus(await routes.brands.GET(request("/api/brands", "GET", accounts[role])), 200, "brand list");
    const data = await response.json();
    const expected = role === "owner" ? brands : [brands[role === "editor" ? 0 : 1]];
    assert.deepEqual(data.map((b: { _id: string }) => b._id).sort(), expected.map(b => b.id).sort());
    for (const b of data) { assert.equal(b.videoCount, 1); assert.equal(b.postedCount, 0); }
  });
  for (let brandIndex = 0; brandIndex < 3; brandIndex++) {
    test(`${role}: all known reads ${brandIndex === 2 ? "hidden" : brandIndex === 0 ? "alpha" : "beta"} brand IDOR`, async () => {
      const b = brands[brandIndex];
      const allowed = role === "owner" || (role === "editor" && brandIndex === 0) || (role === "client-review" && brandIndex === 1);
      for (const endpoint of reads(b)) {
        const response = await expectStatus(await endpoint.invoke(request(endpoint.path, "GET", accounts[role])), allowed ? 200 : 404, `${role} ${endpoint.name} ${b.slug}`);
        if (allowed) { assert.match(response.headers.get("cache-control")!, /no-store/); await endpoint.verify(response); }
        else { assert.doesNotMatch(await response.text(), new RegExp(`${b.videoId}|${b.boardId}|${b.code}`)); }
      }
    });
  }
}

test("empty memberships expose no brands or related resources", async () => {
  await models.User.updateOne({ _id: accounts.editor.id }, { $set: { brands: [] } });
  const response = await expectStatus(await routes.brands.GET(request("/api/brands", "GET", accounts.editor)), 200, "empty memberships");
  assert.deepEqual(await response.json(), []);
  for (const endpoint of reads(brands[0])) await expectStatus(await endpoint.invoke(request(endpoint.path, "GET", accounts.editor)), 404, endpoint.name);
});

test("board population never leaks a corrupted cross-brand video relationship", async () => {
  await models.Board.updateOne({ _id: brands[0].boardId }, { $set: { video: brands[1].videoId } });
  const response = await expectStatus(await routes.board.GET(request(`/api/boards/${brands[0].boardId}`, "GET", accounts.editor), idCtx(brands[0].boardId)), 200, "corrupted board link");
  const data = await response.json(); assert.equal(data.video, null); assert.equal(data.board.video, null); assert.equal(data.videos.length, 1); assert.equal(data.videos[0]._id, brands[0].videoId);
});

// The same mutation inventory exercises beacon, account and DELETE CSRF paths too.
for (const failure of ["no CSRF", "wrong CSRF", "other session CSRF", "no origin", "wrong origin", "cross-site"] as const) {
  test(`all authenticated mutation routes reject ${failure}`, async () => {
    const prior = await snapshot();
    const headers: Record<string, string | null> = failure === "no CSRF" ? { "x-csrf-token": null } : failure === "wrong CSRF" ? { "x-csrf-token": "0".repeat(64) } : failure === "other session CSRF" ? { "x-csrf-token": accounts.editor.csrf } : failure === "no origin" ? { origin: null } : failure === "wrong origin" ? { origin: "https://attacker.invalid" } : { "sec-fetch-site": "cross-site" };
    for (const endpoint of mutations()) await expectStatus(await endpoint.invoke(request(endpoint.path, endpoint.method, accounts.owner, endpoint.body, headers)), 403, `${endpoint.name}: ${failure}`);
    assert.equal(await snapshot(), prior, "CSRF refusals must not mutate records or audits");
  });
}

test("all mutation routes require authentication before writes", async () => {
  const prior = await snapshot();
  for (const endpoint of mutations()) await expectStatus(await endpoint.invoke(request(endpoint.path, endpoint.method, undefined, endpoint.body)), 401, endpoint.name);
  assert.equal(await snapshot(), prior);
});

test("client reviewers are read-only on all content and user-management mutations", async () => {
  const prior = await snapshot();
  for (const endpoint of mutations(brands[1]).filter(endpoint => !endpoint.account)) await expectStatus(await endpoint.invoke(request(endpoint.path, endpoint.method, accounts["client-review"], endpoint.body)), 403, endpoint.name);
  assert.equal(await snapshot(), prior);
});

test("editors cannot create brands, import calendars, delete content or manage users", async () => {
  const prior = await snapshot();
  for (const endpoint of mutations().filter(endpoint => endpoint.ownerOnly)) await expectStatus(await endpoint.invoke(request(endpoint.path, endpoint.method, accounts.editor, endpoint.body)), 403, endpoint.name);
  await expectStatus(await routes.users.GET(request("/api/users", "GET", accounts.editor)), 403, "editor account list");
  await expectStatus(await routes.users.GET(request("/api/users", "GET", accounts["client-review"])), 403, "reviewer account list");
  assert.equal(await snapshot(), prior);
});

test("editor IDOR writes to other and hidden brands are refused without changes", async () => {
  const prior = await snapshot();
  for (const b of brands.slice(1)) for (const endpoint of mutations(b).filter(endpoint => !endpoint.ownerOnly && !endpoint.account)) {
    await expectStatus(await endpoint.invoke(request(endpoint.path, endpoint.method, accounts.editor, endpoint.body)), 404, `${endpoint.name} ${b.slug}`);
  }
  assert.equal(await snapshot(), prior);
});

for (const name of ["brand create", "brand patch", "video create", "video patch", "video delete", "board create", "board put", "board beacon POST", "board patch", "board delete", "board seed", "board push", "setup", "calendar import", "media upload"] as const) {
  test(`owner permitted: ${name}`, async () => {
    const endpoint = mutations().find(endpoint => endpoint.name === name)!;
    await expectStatus(await endpoint.invoke(request(endpoint.path, endpoint.method, accounts.owner, endpoint.body)), endpoint.success ?? 200, name);
  });
  if (!["brand create", "video delete", "board delete", "calendar import"].includes(name)) {
    test(`assigned editor permitted: ${name}`, async () => {
      const endpoint = mutations().find(endpoint => endpoint.name === name)!;
      await expectStatus(await endpoint.invoke(request(endpoint.path, endpoint.method, accounts.editor, endpoint.body)), endpoint.success ?? 200, name);
    });
  }
}

for (const problem of ["unknown field", "operator", "dotted field", "prototype", "oversize", "wrong content type"] as const) {
  test(`JSON mutation contracts reject ${problem} before writing`, async () => {
    const prior = await snapshot();
    for (const endpoint of mutations().filter(endpoint => endpoint.readsJson !== false)) {
      const extra = problem === "unknown field" ? { unexpectedFixtureField: true } : problem === "operator" ? { $set: { role: "owner" } } : problem === "dotted field" ? { "contact.email": "bad@security.invalid" } : problem === "prototype" ? JSON.parse('{"__proto__":{"polluted":true}}') : {};
      const raw = problem === "oversize" ? JSON.stringify({ ...endpoint.body, padding: "x".repeat(4_600_000) }) : JSON.stringify({ ...endpoint.body, ...extra });
      const response = await endpoint.invoke(request(endpoint.path, endpoint.method, accounts.owner, undefined, problem === "wrong content type" ? { "content-type": "text/plain" } : {}, raw));
      await expectStatus(response, problem === "oversize" ? 413 : problem === "wrong content type" ? 415 : 400, `${endpoint.name}: ${problem}`);
      if (["operator", "dotted field", "prototype"].includes(problem)) assert.match((await response.json()).error, /invalid JSON field/);
    }
    assert.equal(await snapshot(), prior);
    assert.equal(({} as { polluted?: boolean }).polluted, undefined);
  });
}

test("login JSON rejects operators, unknown fields, malformed and oversized bodies", async () => {
  for (const [raw, expected] of [
    ['{"email":{"$ne":null},"password":"ThrowawaySecurityPasswordOnly"}', 400],
    [JSON.stringify({ email: accounts.owner.email, password: PASSWORD, role: "owner" }), 400],
    ["{", 400], ["[]", 400], ["null", 400],
    [JSON.stringify({ email: accounts.owner.email, password: PASSWORD, padding: "x".repeat(4001) }), 413],
  ] as const) await expectStatus(await routes.login.POST(request("/api/auth/login", "POST", undefined, undefined, {}, raw)), expected, "login JSON");
});

test("nested operators, dotted keys, excessive nesting and nested unknown fields are rejected", async () => {
  const prior = await snapshot();
  const b = brands[0];
  for (const body of [{ contact: { email: { $ne: null } } }, { contact: { "nested.email": "bad" } }, { contact: { constructor: "bad" } }, { contact: { unexpected: "bad" } }]) {
    await expectStatus(await routes.brand.PATCH(request(`/api/brands/${b.slug}`, "PATCH", accounts.editor, body), slugCtx(b.slug)), 400, "nested brand fields");
  }
  let nested: unknown = "leaf"; for (let i = 0; i < 34; i++) nested = { child: nested };
  await expectStatus(await routes.board.PUT(request(`/api/boards/${b.boardId}`, "PUT", accounts.editor, { elements: [{ nested }], expectedAt: b.at }), idCtx(b.boardId)), 400, "depth limit");
  assert.equal(await snapshot(), prior);
});

test("enum, numeric, date, URL, scene and nested-field validation prevents writes", async () => {
  const prior = await snapshot(); const b = brands[0];
  for (const body of [{ kind: "admin" }, { status: "published" }, { channels: [{ platform: "Unknown" }] }, { palette: { accent: "red" } }, { contact: { maps: "javascript:alert(1)" } }, { research: [{ title: "Unsafe", source: "data:text/html,bad" }] }]) {
    await expectStatus(await routes.brand.PATCH(request(`/api/brands/${b.slug}`, "PATCH", accounts.editor, body), slugCtx(b.slug)), 400, `brand validation ${JSON.stringify(body)}`);
  }
  for (const body of [{ status: "published" }, { duration: -1 }, { duration: 86401 }, { reactive: "yes" }, { date: "2027-02-30" }, { platforms: [{ name: "Unknown" }] }, { script: [{ screen: "Valid", surprise: "bad" }] }, { title: "" }]) {
    await expectStatus(await routes.video.PATCH(request(`/api/videos/${b.videoId}`, "PATCH", accounts.editor, body), idCtx(b.videoId)), 400, `video validation ${JSON.stringify(body)}`);
  }
  for (const body of [{ kind: "admin" }, { name: "" }]) await expectStatus(await routes.board.PATCH(request(`/api/boards/${b.boardId}`, "PATCH", accounts.editor, body), idCtx(b.boardId)), 400, "board enum");
  for (const body of [{ elements: "bad", expectedAt: b.at }, { elements: [null], expectedAt: b.at }, { elements: [], expectedAt: "yesterday" }, { elements: [{ link: "javascript:alert(1)" }], expectedAt: b.at }, { elements: [], expectedAt: b.at, appState: { theme: "invalid" } }]) {
    await expectStatus(await routes.board.PUT(request(`/api/boards/${b.boardId}`, "PUT", accounts.editor, body), idCtx(b.boardId)), 400, "scene validation");
  }
  await expectStatus(await routes.push.POST(request(`/api/boards/${b.boardId}/push`, "POST", accounts.editor, { mode: "publish" }), idCtx(b.boardId)), 400, "push mode");
  await expectStatus(await routes.seed.POST(request(`/api/boards/${b.boardId}/seed`, "POST", accounts.editor, { planning: "yes" }), idCtx(b.boardId)), 400, "seed boolean");
  await expectStatus(await routes.setup.POST(request(`/api/brands/${b.slug}/setup`, "POST", accounts.editor, { items: [{ id: "same", label: "A" }, { id: "same", label: "B" }] }), slugCtx(b.slug)), 400, "duplicate setup ids");
  assert.equal(await snapshot(), prior);
});

test("relationships stay within the brand even for owners with access to both brands", async () => {
  const prior = await snapshot(); const a = brands[0]; const b = brands[1];
  for (const credential of [accounts.owner, accounts.editor]) {
    await expectStatus(await routes.videos.POST(request(`/api/brands/${a.slug}/videos`, "POST", credential, { title: "Cross-brand", board: b.boardId }), slugCtx(a.slug)), 404, "video creation foreign board");
    await expectStatus(await routes.video.PATCH(request(`/api/videos/${a.videoId}`, "PATCH", credential, { board: b.boardId }), idCtx(a.videoId)), 404, "video foreign board");
    await expectStatus(await routes.boards.POST(request(`/api/brands/${a.slug}/boards`, "POST", credential, { video: b.videoId }), slugCtx(a.slug)), 404, "board creation foreign video");
    await expectStatus(await routes.board.PATCH(request(`/api/boards/${a.boardId}`, "PATCH", credential, { video: b.videoId }), idCtx(a.boardId)), 404, "board foreign video");
    await expectStatus(await routes.seed.POST(request(`/api/boards/${a.boardId}/seed`, "POST", credential, { video: b.code, replace: true, expectedAt: a.at }), idCtx(a.boardId)), 404, "seed foreign video code");
  }
  assert.equal(await snapshot(), prior);
});

test("bad route IDs and unsafe query values do not become MongoDB operators", async () => {
  for (const id of ["not-an-id", "{\"$ne\":null}", "a".repeat(25)]) {
    await expectStatus(await routes.board.GET(request(`/api/boards/${encodeURIComponent(id)}`, "GET", accounts.owner), idCtx(id)), 400, "board ID");
    await expectStatus(await routes.media.GET(request(`/api/media/${encodeURIComponent(id)}`, "GET", accounts.owner), idCtx(id)), 400, "media ID");
  }
  for (const month of ["2027-13", "{\"$ne\":null}", "2027-01-extra"]) {
    const path = `/api/brands/${brands[0].slug}/videos?month=${encodeURIComponent(month)}`;
    await expectStatus(await routes.videos.GET(request(path, "GET", accounts.owner), slugCtx(brands[0].slug)), 400, "month query");
    await expectStatus(await routes.export.GET(request(path.replace("/videos?", "/export?"), "GET", accounts.owner), slugCtx(brands[0].slug)), 400, "export month query");
  }
  await expectStatus(await routes.activity.GET(request(`/api/brands/${brands[0].slug}/activity?limit=201`, "GET", accounts.owner), slugCtx(brands[0].slug)), 400, "activity limit");
});

test("board PUT/POST requires optimistic concurrency and preserves omitted files/state", async () => {
  const b = brands[0];
  const original = await models.Board.findById(b.boardId).lean(); assert.ok(original);
  const newElements = [{ id: "saved", type: "rectangle", x: 10, y: 20 }];
  const first = await expectStatus(await routes.board.PUT(request(`/api/boards/${b.boardId}`, "PUT", accounts.editor, { elements: newElements, expectedAt: b.at }), idCtx(b.boardId)), 200, "first save");
  const savedAt = (await first.json()).at;
  assert.notEqual(savedAt, b.at);
  const saved = await models.Board.findById(b.boardId).lean(); assert.ok(saved);
  assert.deepEqual(saved.files, original.files); assert.deepEqual(saved.appState, original.appState); assert.deepEqual(saved.elements, newElements);
  const prior = await snapshot();
  for (const method of ["PUT", "POST"] as const) {
    await expectStatus(await routes.board[method](request(`/api/boards/${b.boardId}`, method, accounts.editor, { elements: [{ id: "stale" }], files: {}, expectedAt: b.at }), idCtx(b.boardId)), 409, `${method} stale save`);
    await expectStatus(await routes.board[method](request(`/api/boards/${b.boardId}`, method, accounts.editor, { elements: [] }), idCtx(b.boardId)), 400, `${method} missing expectedAt`);
  }
  assert.equal(await snapshot(), prior);
  await expectStatus(await routes.board.POST(request(`/api/boards/${b.boardId}`, "POST", accounts.editor, { elements: [], files: {}, expectedAt: savedAt }), idCtx(b.boardId)), 200, "beacon current save");
  assert.deepEqual((await models.Board.findById(b.boardId).lean())!.files, {}, "explicit files:{} clears files");
});

test("simultaneous board writers with the same expectedAt have exactly one winner", async () => {
  const b = brands[0];
  const responses = await Promise.all(["one", "two"].map(id => routes.board.PUT(request(`/api/boards/${b.boardId}`, "PUT", accounts.editor, { elements: [{ id, type: "rectangle" }], expectedAt: b.at }), idCtx(b.boardId))));
  assert.deepEqual(responses.map(res => res.status).sort(), [200, 409]);
  assert.equal(await models.Activity.countDocuments({ action: "board saved" }), 1);
});

test("seed refuses implicit replacement and stale expectedAt, preserving raster files", async () => {
  const b = brands[0]; const prior = await snapshot();
  await expectStatus(await routes.seed.POST(request(`/api/boards/${b.boardId}/seed`, "POST", accounts.editor, { video: b.code }), idCtx(b.boardId)), 409, "implicit seed replacement");
  await expectStatus(await routes.seed.POST(request(`/api/boards/${b.boardId}/seed`, "POST", accounts.editor, { video: b.code, replace: true }), idCtx(b.boardId)), 400, "seed missing timestamp");
  await expectStatus(await routes.seed.POST(request(`/api/boards/${b.boardId}/seed`, "POST", accounts.editor, { video: b.code, replace: true, expectedAt: "2000-01-01T00:00:00.000Z" }), idCtx(b.boardId)), 409, "seed stale timestamp");
  assert.equal(await snapshot(), prior);
  const files = (await models.Board.findById(b.boardId).lean())!.files;
  await expectStatus(await routes.seed.POST(request(`/api/boards/${b.boardId}/seed`, "POST", accounts.editor, { video: b.code, replace: true, expectedAt: b.at }), idCtx(b.boardId)), 200, "seed current timestamp");
  assert.deepEqual((await models.Board.findById(b.boardId).lean())!.files, files);
});

test("board scene budgets and raster-only new files are enforced", async () => {
  const b = brands[0]; const prior = await snapshot();
  for (const body of [
    { elements: Array.from({ length: 10001 }, (_, i) => ({ id: String(i) })), expectedAt: b.at },
    { elements: [], files: { huge: { id: "huge", mimeType: "image/png", dataURL: `data:image/png;base64,${"A".repeat(3_500_001)}` } }, expectedAt: b.at },
    { elements: [], files: { svg: { id: "svg", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,PHN2Zy8+" } }, expectedAt: b.at },
    { elements: [], files: { bad: { id: "bad", mimeType: "image/png", dataURL: "javascript:alert(1)" } }, expectedAt: b.at },
    { elements: [], files: { mismatch: { id: "other", mimeType: "image/png", dataURL: DATA_URL } }, expectedAt: b.at },
  ]) await expectStatus(await routes.board.PUT(request(`/api/boards/${b.boardId}`, "PUT", accounts.editor, body), idCtx(b.boardId)), 400, "board budget/files");
  assert.equal(await snapshot(), prior);
});

test("media upload verifies raster bytes, provenance, MIME and the decoded 3MB budget", async () => {
  const b = brands[0]; const prior = await snapshot();
  const oversized = Buffer.alloc(3_000_001); PNG.subarray(0, 8).copy(oversized);
  for (const [dataURL, rights, status] of [
    ["data:image/svg+xml;base64,PHN2Zy8+", "Fixture", 400],
    [`data:image/png;base64,${Buffer.alloc(20).toString("base64")}`, "Fixture", 400],
    [DATA_URL.replace("image/png", "image/jpeg"), "Fixture", 400],
    [DATA_URL, "", 400],
    [`data:image/png;base64,${oversized.toString("base64")}`, "Fixture", 413],
  ] as const) await expectStatus(await routes.mediaList.POST(request(`/api/brands/${b.slug}/media`, "POST", accounts.editor, { name: "Fixture", rights, dataURL }), slugCtx(b.slug)), status, "media validation");
  assert.equal(await snapshot(), prior);
  const response = await expectStatus(await routes.mediaList.POST(request(`/api/brands/${b.slug}/media`, "POST", accounts.editor, { name: "Fixture upload", rights: "Throwaway fixture", dataURL: DATA_URL }), slugCtx(b.slug)), 201, "valid raster");
  const media = await models.Media.findById((await response.json())._id).select("+data"); assert.ok(media); assert.equal(String(media.createdBy), accounts.editor.id); assert.deepEqual(Buffer.from(media.data), PNG);
});

test("audits and updatedBy use authenticated identity, ignoring x-actor", async () => {
  const b = brands[0];
  for (const endpoint of mutations().filter(endpoint => ["brand patch", "video patch", "board patch", "setup", "media upload"].includes(endpoint.name))) {
    await expectStatus(await endpoint.invoke(request(endpoint.path, endpoint.method, accounts.editor, endpoint.body, { "x-actor": "owner@attacker.invalid" })), endpoint.success ?? 200, `audit ${endpoint.name}`);
  }
  const audits = await models.Activity.find({ action: { $ne: "fixture" } }).lean(); assert.equal(audits.length, 5);
  for (const audit of audits) { assert.equal(String(audit.user), accounts.editor.id); assert.equal(audit.who, accounts.editor.email); assert.equal(audit.userName, "Fixture Editor"); assert.equal(audit.userRole, "editor"); }
  assert.equal((await models.Video.findById(b.videoId).lean())!.updatedBy, accounts.editor.email);
  assert.equal((await models.Board.findById(b.boardId).lean())!.updatedBy, accounts.editor.email);
  const response = await expectStatus(await routes.activity.GET(request(`/api/brands/${b.slug}/activity`, "GET", accounts.editor), slugCtx(b.slug)), 200, "activity feed");
  assert.doesNotMatch(JSON.stringify(await response.json()), /owner@attacker/);
});

test("owner account creation translates assigned brand slugs into ObjectIds and hides secrets", async () => {
  const body = { email: "NEW@security.invalid", name: "New fixture", password: PASSWORD, role: "editor", brands: [brands[1].slug, brands[0].slug] };
  const response = await expectStatus(await routes.users.POST(request("/api/users", "POST", accounts.owner, body, { "x-actor": "forged" })), 201, "create account");
  const data = await response.json(); assert.equal(data.email, "new@security.invalid"); assert.deepEqual(data.brands.sort(), body.brands.sort());
  assert.ok(!("passwordHash" in data)); assert.ok(!("authVersion" in data));
  const stored = await models.User.findById(data.id).select("+passwordHash").lean(); assert.ok(stored);
  assert.deepEqual(stored.brands.map(String).sort(), [brands[0].id, brands[1].id].sort()); assert.notEqual(stored.passwordHash, PASSWORD); assert.match(stored.passwordHash, /^scrypt:/);
  const { verifyPassword } = await import("../src/lib/password"); assert.ok(await verifyPassword(PASSWORD, stored.passwordHash));
  await expectStatus(await routes.users.POST(request("/api/users", "POST", accounts.owner, body)), 409, "duplicate email");
  const list = await expectStatus(await routes.users.GET(request("/api/users", "GET", accounts.owner)), 200, "owner users");
  assert.doesNotMatch(JSON.stringify(await list.json()), /passwordHash|authVersion|scrypt:/);
  const audit = await models.Activity.findOne({ action: "account created" }).lean(); assert.ok(audit); assert.equal(String(audit.user), accounts.owner.id); assert.equal(audit.who, accounts.owner.email);
});

test("user creation validates roles, unique known slugs, password and fields before writing", async () => {
  const prior = await snapshot();
  const valid = { email: "new@security.invalid", name: "New", password: PASSWORD, role: "editor", brands: [brands[0].slug] };
  for (const patch of [{ role: "admin" }, { brands: [brands[0].id] }, { brands: ["missing-fixture"] }, { brands: [brands[0].slug, brands[0].slug] }, { password: "short" }, { email: "invalid" }, { authVersion: 99 }, { active: false }]) {
    await expectStatus(await routes.users.POST(request("/api/users", "POST", accounts.owner, { ...valid, ...patch })), 400, `user fields ${JSON.stringify(patch)}`);
  }
  assert.equal(await snapshot(), prior);
});

test("all active owners, including other owners, are protected from demotion and disabling", async () => {
  const other = await models.User.create({ email: "other-owner@security.invalid", name: "Other Owner", role: "owner", passwordHash });
  const prior = await snapshot();
  for (const id of [accounts.owner.id, String(other._id)]) for (const body of [{ role: "editor" }, { role: "client-review" }, { active: false }]) {
    await expectStatus(await routes.user.PATCH(request(`/api/users/${id}`, "PATCH", accounts.owner, body), idCtx(id)), 403, `protected owner ${id}`);
  }
  await expectStatus(await routes.user.PATCH(request(`/api/users/${accounts.owner.id}`, "PATCH", accounts.owner, { password: NEW_PASSWORD }), idCtx(accounts.owner.id)), 403, "own admin password reset forbidden");
  assert.equal(await snapshot(), prior);
});

test("membership changes revoke sessions, increment version and replace authorization scope", async () => {
  const old = await signedIn("editor");
  const response = await expectStatus(await routes.user.PATCH(request(`/api/users/${old.id}`, "PATCH", accounts.owner, { brands: [brands[1].slug] }), idCtx(old.id)), 200, "reassign membership");
  assert.deepEqual((await response.json()).brands, [brands[1].slug]);
  const user = await models.User.findById(old.id).lean(); assert.ok(user); assert.equal(user.authVersion, 1); assert.deepEqual(user.brands.map(String), [brands[1].id]); assert.equal(await models.Session.countDocuments({ user: old.id }), 0);
  await expectStatus(await routes.session.GET(request("/api/auth/session", "GET", old)), 401, "old membership session");
  const current = await signedIn("editor");
  await expectStatus(await routes.brand.GET(request(`/api/brands/${brands[0].slug}`, "GET", current), slugCtx(brands[0].slug)), 404, "former brand");
  await expectStatus(await routes.brand.GET(request(`/api/brands/${brands[1].slug}`, "GET", current), slugCtx(brands[1].slug)), 200, "new brand");
});

for (const change of ["role", "active"] as const) {
  test(`account ${change} security change revokes all target sessions`, async () => {
    const old = await signedIn("editor");
    await expectStatus(await routes.user.PATCH(request(`/api/users/${old.id}`, "PATCH", accounts.owner, change === "role" ? { role: "client-review" } : { active: false }), idCtx(old.id)), 200, change);
    assert.equal(await models.Session.countDocuments({ user: old.id }), 0);
    assert.equal((await models.User.findById(old.id).lean())!.authVersion, 1);
    await expectStatus(await routes.session.GET(request("/api/auth/session", "GET", old)), 401, `stale ${change}`);
  });
}

test("cosmetic user changes do not revoke sessions or increment authVersion", async () => {
  const old = accounts.editor;
  await expectStatus(await routes.user.PATCH(request(`/api/users/${old.id}`, "PATCH", accounts.owner, { name: "Renamed fixture" }), idCtx(old.id)), 200, "rename");
  assert.equal((await models.User.findById(old.id).lean())!.authVersion, 0);
  const response = await expectStatus(await routes.session.GET(request("/api/auth/session", "GET", old)), 200, "session after rename"); assert.equal((await response.json()).user.name, "Renamed fixture");
});

for (const role of ["owner", "editor", "client-review"] as const) {
  test(`${role} may change own password; all prior sessions are revoked`, async () => {
    const old = await signedIn(role); const other = accounts[role];
    const response = await expectStatus(await routes.password.POST(request("/api/auth/password", "POST", old, { currentPassword: PASSWORD, password: NEW_PASSWORD })), 200, "password change");
    assert.match(response.headers.get("set-cookie")!, /studio_session=;/); assert.match(response.headers.get("set-cookie")!, /Max-Age=0/i);
    assert.equal(await models.Session.countDocuments({ user: old.id }), 0); assert.equal((await models.User.findById(old.id).lean())!.authVersion, 1);
    for (const credential of [old, other]) await expectStatus(await routes.session.GET(request("/api/auth/session", "GET", credential)), 401, "revoked password session");
    await expectStatus(await login(old.email, PASSWORD), 401, "old password"); await expectStatus(await login(old.email, NEW_PASSWORD), 200, "new password");
    const audit = await models.Activity.findOne({ action: "password changed" }).lean(); assert.ok(audit); assert.equal(String(audit.user), old.id); assert.equal(audit.who, old.email);
  });
  test(`${role} logout revokes only that session and expires the cookie`, async () => {
    const current = await signedIn(role);
    const response = await expectStatus(await routes.logout.POST(request("/api/auth/logout", "POST", current, {})), 200, "logout");
    assert.match(response.headers.get("set-cookie")!, /Max-Age=0/i); assert.match(response.headers.get("set-cookie")!, /HttpOnly/i); assert.match(response.headers.get("set-cookie")!, /SameSite=Strict/i);
    await expectStatus(await routes.session.GET(request("/api/auth/session", "GET", current)), 401, "logged-out session");
    await expectStatus(await routes.session.GET(request("/api/auth/session", "GET", accounts[role])), 200, "other session remains");
  });
}

test("password validation and incorrect current password leave sessions and hash unchanged", async () => {
  const prior = await models.User.findById(accounts.editor.id).select("+passwordHash").lean(); assert.ok(prior);
  for (const body of [{ currentPassword: "WrongThrowawayPassword", password: NEW_PASSWORD }, { currentPassword: PASSWORD, password: "short" }, { password: NEW_PASSWORD }]) {
    await expectStatus(await routes.password.POST(request("/api/auth/password", "POST", accounts.editor, body)), 400, "password validation");
  }
  const saved = await models.User.findById(accounts.editor.id).select("+passwordHash").lean(); assert.ok(saved); assert.equal(saved.passwordHash, prior.passwordHash); assert.equal(saved.authVersion, 0);
  await expectStatus(await routes.session.GET(request("/api/auth/session", "GET", accounts.editor)), 200, "session retained");
});

test("owner password reset revokes target sessions but preserves the acting owner's session", async () => {
  const old = await signedIn("editor");
  await expectStatus(await routes.user.PATCH(request(`/api/users/${old.id}`, "PATCH", accounts.owner, { password: NEW_PASSWORD }), idCtx(old.id)), 200, "owner reset");
  assert.equal(await models.Session.countDocuments({ user: old.id }), 0); assert.equal((await models.User.findById(old.id).lean())!.authVersion, 1);
  await expectStatus(await routes.session.GET(request("/api/auth/session", "GET", old)), 401, "reset session revoked");
  await expectStatus(await routes.session.GET(request("/api/auth/session", "GET", accounts.owner)), 200, "owner session retained");
  await expectStatus(await login(old.email, PASSWORD), 401, "old password after reset"); await expectStatus(await login(old.email, NEW_PASSWORD), 200, "reset password");
  const audit = await models.Activity.findOne({ action: "account updated", target: old.id }).lean(); assert.ok(audit); assert.equal(String(audit.user), accounts.owner.id);
});

test("invalid calendar import is fully validated before any brand/video/audit writes", async () => {
  const prior = await snapshot(); const b = brands[0];
  for (const body of [
    { slug: brands[1].slug, client: "Wrong slug", videos: [{ id: "IMPORT", title: "Valid" }] },
    { slug: b.slug, client: "Do not change", videos: [{ id: "VALID", title: "Valid" }, { id: "BAD", title: "Bad", status: "published" }] },
    { slug: b.slug, videos: [{ id: "DUP", title: "A" }, { id: "DUP", title: "B" }] },
    { slug: b.slug, platforms: ["Unknown"], videos: [{ id: "VALID", title: "Valid" }] },
  ]) await expectStatus(await routes.import.POST(request(`/api/brands/${b.slug}/import`, "POST", accounts.owner, body), slugCtx(b.slug)), 400, "invalid import");
  assert.equal(await snapshot(), prior);
});

test("CSV export neutralizes spreadsheet formulas", async () => {
  const b = brands[0]; await models.Video.updateOne({ _id: b.videoId }, { $set: { title: '=HYPERLINK("https://attacker.invalid")', notes: "+SUM(1,2)" } });
  const response = await expectStatus(await routes.export.GET(request(`/api/brands/${b.slug}/export`, "GET", accounts.editor), slugCtx(b.slug)), 200, "CSV formulas");
  const csv = await response.text(); assert.ok(csv.includes("\"'=HYPERLINK")); assert.ok(csv.includes("\"'+SUM"));
});

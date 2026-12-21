import { NextResponse } from "next/server";
import { Brand, Video, Board, STATUSES, PLATFORMS, logActivity } from "@/lib/models";
import { withAuth, bad, who } from "@/lib/api";
import { brandFilter, requireBrandAccess } from "@/lib/auth";
import { readJson, objectId, stringField } from "@/lib/validation";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ slug: string }> };
const TEXT = ["code", "month", "date", "day", "time", "title", "hook", "pillar", "format", "series", "goal", "assets_note", "spoken", "caption", "cta", "composition", "notes", "output", "rendered_at"];
const KEYS = [...TEXT, "reactive", "duration", "script", "assets", "platforms", "status", "board"];
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { slug } = await params;
    const month = new URL(req.url).searchParams.get("month");
    if (month !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return bad("month must be YYYY-MM");
    const brand = await Brand.findOne({ slug, ...brandFilter() }).lean();
    if (!brand) return bad("no such brand", 404);
    const q = { $and: [brandFilter("brand"), { brand: brand._id }], ...(month ? { month } : {}) };
    return NextResponse.json(await Video.find(q).sort({ date: 1, code: 1 }).limit(2000).lean());
  });
}

export async function POST(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { slug } = await params;
    const brand = await Brand.findOne({ slug, ...brandFilter() }).lean();
    if (!brand) return bad("no such brand", 404);
    await requireBrandAccess(String(brand._id));
    const body = await readJson(req, KEYS, 1_000_000);
    const title = stringField(body.title, "title", 2000, true);
    const result = validateVideo(body);
    if (result.error) return bad(result.error);
    const patch = result.patch;
    if ("board" in body) {
      patch.board = body.board === null ? null : objectId(body.board);
      if (patch.board && !await Board.exists({ _id: patch.board, $and: [brandFilter("brand"), { brand: brand._id }] })) return bad("no such board for this brand", 404);
    }
    const scope = { $and: [brandFilter("brand"), { brand: brand._id }] };
    const seq = await Video.countDocuments(scope);
    const code = typeof patch.code === "string" ? patch.code : `${slug.split("-").map((s) => s[0]).join("").toUpperCase()}-${String(seq + 1).padStart(3, "0")}`;
    if (await Video.exists({ ...scope, code })) return bad("a video with this code already exists", 409);
    const video = await Video.create({ ...patch, title, brand: brand._id, code, updatedBy: who(req) });
    await logActivity(brand._id, who(req), "created", video.code, video.title);
    return NextResponse.json(video, { status: 201 });
  });
}

function validateVideo(body: Record<string, unknown>) {
  const patch: Record<string, unknown> = {};
  for (const key of TEXT) if (key in body) {
    if (typeof body[key] !== "string") return { patch, error: `${key} must be a string` };
    patch[key] = stringField(body[key], key, ["notes", "caption", "spoken", "assets_note", "goal"].includes(key) ? 20000 : 2000, key === "title" || key === "code");
  }
  if ("code" in patch) {
    const code = (patch.code as string).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{0,99}$/.test(code)) return { patch, error: "invalid video code" };
    patch.code = code;
  }
  if ("date" in patch && patch.date !== "" && (typeof patch.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(patch.date) || !Number.isFinite(Date.parse(patch.date)) || new Date(patch.date).toISOString().slice(0, 10) !== patch.date)) return { patch, error: "date must be YYYY-MM-DD" };
  if ("status" in body) {
    if (typeof body.status !== "string" || !(STATUSES as readonly string[]).includes(body.status)) return { patch, error: "invalid video status" };
    patch.status = body.status;
  }
  if ("reactive" in body) {
    if (typeof body.reactive !== "boolean") return { patch, error: "reactive must be boolean" };
    patch.reactive = body.reactive;
  }
  if ("duration" in body) {
    if (typeof body.duration !== "number" || !Number.isFinite(body.duration) || body.duration < 0 || body.duration > 86400) return { patch, error: "duration must be between 0 and 86400 seconds" };
    patch.duration = body.duration;
  }
  if ("assets" in body) {
    if (!Array.isArray(body.assets) || body.assets.length > 500) return { patch, error: "assets must be an array of at most 500 strings" };
    patch.assets = body.assets.map((v) => stringField(v, "asset", 2000, true));
  }
  for (const [key, fields, max] of [["script", ["t", "screen", "motion", "audio"], 1000], ["platforms", ["name", "cut", "caption"], 20]] as const) {
    if (!(key in body)) continue;
    const list = body[key];
    if (!Array.isArray(list) || list.length > max) return { patch, error: `${key} must be an array of at most ${max} objects` };
    const clean: Record<string, unknown>[] = [];
    for (const item of list) {
      if (!record(item) || Object.keys(item).some((k) => !(fields as readonly string[]).includes(k))) return { patch, error: `invalid ${key} fields` };
      const entry: Record<string, unknown> = {};
      for (const field of fields) if (field in item) {
        if (typeof item[field] !== "string") return { patch, error: `${key}.${field} must be a string` };
        entry[field] = stringField(item[field], `${key}.${field}`, field === "caption" || field === "screen" ? 20000 : 2000);
      }
      if (key === "platforms" && (typeof item.name !== "string" || !(PLATFORMS as readonly string[]).includes(item.name))) return { patch, error: "invalid platform name" };
      clean.push(entry);
    }
    patch[key] = clean;
  }
  return { patch, error: null };
}

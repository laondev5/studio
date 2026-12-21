import { NextResponse } from "next/server";
import { Video, Board, STATUSES, PLATFORMS, logActivity } from "@/lib/models";
import { withAuth, bad, who } from "@/lib/api";
import { brandFilter, requireBrandAccess, requireOwner } from "@/lib/auth";
import { readJson, objectId, stringField } from "@/lib/validation";
import { HttpError } from "@/lib/auth-context";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
const TEXT = ["code", "month", "date", "day", "time", "title", "hook", "pillar", "format", "series", "goal", "assets_note", "spoken", "caption", "cta", "composition", "notes", "output", "rendered_at"];
const KEYS = [...TEXT, "reactive", "duration", "script", "assets", "platforms", "status", "board"];
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

async function lookup(id: string) {
  const value = stringField(id, "video id or code", 100, true)!;
  if (/^[a-fA-F0-9]{24}$/.test(value)) return { ...brandFilter("brand"), _id: objectId(value) };
  const key = { ...brandFilter("brand"), code: value.toUpperCase() };
  const matches = await Video.find(key).select("_id").limit(2).lean();
  if (matches.length > 1) throw new HttpError("video code is ambiguous across brands; use the video id", 409);
  return matches.length ? { ...brandFilter("brand"), _id: matches[0]._id } : key;
}

export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const video = await Video.findOne(await lookup(id)).lean();
    return video ? NextResponse.json(video) : bad("no such video", 404);
  });
}

export async function PATCH(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const key = await lookup(id);
    const prior = await Video.findOne(key).lean();
    if (!prior) return bad("no such video", 404);
    await requireBrandAccess(String(prior.brand));
    const body = await readJson(req, KEYS, 1_000_000);
    if (!Object.keys(body).length) return bad("at least one editable field is required");
    const result = validateVideo(body);
    if (result.error) return bad(result.error);
    const patch = result.patch;
    if ("board" in body) {
      patch.board = body.board === null ? null : objectId(body.board);
      if (patch.board && !await Board.exists({ _id: patch.board, $and: [brandFilter("brand"), { brand: prior.brand }] })) return bad("no such board for this brand", 404);
    }
    patch.updatedBy = who(req);
    const video = await Video.findOneAndUpdate({ _id: prior._id, ...brandFilter("brand") }, { $set: patch }, { new: true, runValidators: true }).lean();
    if (!video) return bad("no such video", 404);
    const action = "status" in patch && patch.status !== prior.status ? `status → ${video.status}` : "updated";
    await logActivity(video.brand, who(req), action, video.code, Object.keys(body).join(", "));
    return NextResponse.json(video);
  });
}

export async function DELETE(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    await requireOwner();
    const { id } = await params;
    const video = await Video.findOneAndDelete(await lookup(id));
    if (!video) return bad("no such video", 404);
    await logActivity(video.brand, who(req), "deleted", video.code, video.title);
    return NextResponse.json({ deleted: video.code });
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

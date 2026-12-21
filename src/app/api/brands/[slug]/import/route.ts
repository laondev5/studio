import { NextResponse } from "next/server";
import { Brand, Video, STATUSES, PLATFORMS, logActivity } from "@/lib/models";
import { withAuth, bad, who } from "@/lib/api";
import { brandFilter, requireOwner } from "@/lib/auth";
import { readJson, stringField, safeUrl } from "@/lib/validation";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ slug: string }> };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const VIDEO_TEXT = ["month", "date", "day", "time", "title", "hook", "pillar", "format", "series", "goal", "assets_note", "spoken", "caption", "cta", "composition", "notes", "output", "rendered_at"];
const VIDEO_KEYS = ["id", ...VIDEO_TEXT, "reactive", "duration_s", "script", "assets", "platforms", "status", "updated", "facebook_footer"];

/** Owner-only plan import, validated completely before any records are written. */
export async function POST(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    await requireOwner();
    const { slug } = await params;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 48) return bad("invalid brand slug");
    const cal = await readJson(req, ["schema", "client", "slug", "updated", "handle", "platforms", "videos", ...Object.keys(FIELDS)]);
    if ("slug" in cal && stringField(cal.slug, "slug", 48, true) !== slug) return bad("calendar slug must match the requested brand");
    if ("schema" in cal && (typeof cal.schema !== "number" || !Number.isInteger(cal.schema) || cal.schema < 1 || cal.schema > 100)) return bad("invalid calendar schema");
    if ("updated" in cal) stringField(cal.updated, "updated", 100);
    const handle = "handle" in cal ? stringField(cal.handle, "handle", 200)! : "";
    const name = "client" in cal ? stringField(cal.client, "client", 200, true)! : "name" in cal ? stringField(cal.name, "name", 200, true)! : slug;
    if (!Array.isArray(cal.videos) || !cal.videos.length || cal.videos.length > 1000) return bad("videos must contain 1 to 1000 entries");
    const fields: Record<string, unknown> = {};
    for (const key of Object.keys(FIELDS)) if (key in cal) fields[key] = cal[key];
    fields.name = name;
    const brandResult = validateBrand(fields);
    if (brandResult.error) return bad(brandResult.error);
    const platforms = "platforms" in cal ? cal.platforms : [];
    if (!Array.isArray(platforms) || platforms.length > 20 || !platforms.every((p) => typeof p === "string" && (PLATFORMS as readonly string[]).includes(p))) return bad("invalid platforms array");
    if (new Set(platforms).size !== platforms.length) return bad("platforms must be unique");
    const videos: Record<string, unknown>[] = [];
    for (const entry of cal.videos) {
      const result = validateVideo(entry);
      if (result.error) return bad(result.error);
      videos.push(result.patch);
    }
    if (new Set(videos.map((v) => v.code)).size !== videos.length) return bad("video codes must be unique");

    const key = { slug, ...brandFilter() };
    const prior = await Brand.findOne(key).lean();
    const patch = brandResult.patch;
    if (Array.isArray(patch.setup)) {
      const done = new Map((prior?.setup || []).map((s) => [s.id, s.done]));
      patch.setup = (patch.setup as Record<string, unknown>[]).map((s) => ({ ...s, done: done.get(s.id as string) ?? s.done ?? false }));
    }
    if ("platforms" in cal) {
      patch.channels = platforms.map((platform) => {
        const was = prior?.channels.find((c) => c.platform === platform);
        return was || { platform, handle, exists: platform === "Facebook", note: "confirm" };
      });
    }
    const brand = await Brand.findOneAndUpdate(key, { $set: patch, $setOnInsert: { slug } }, { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }).lean();
    if (!brand) return bad("could not import brand", 409);
    await logActivity(brand._id, who(req), "brand imported", brand.slug, "calendar.json");
    let created = 0, updated = 0;
    for (const v of videos) {
      const videoKey = { code: v.code as string, $and: [brandFilter("brand"), { brand: brand._id }] };
      const existing = await Video.exists(videoKey);
      const { status, output, rendered_at, ...plan } = v;
      const video = await Video.findOneAndUpdate(videoKey, {
        $set: { ...plan, brand: brand._id, updatedBy: who(req) },
        $setOnInsert: { status: status ?? "planned", output: output ?? "", rendered_at: rendered_at ?? "" },
      }, { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }).lean();
      if (!video) return bad("could not import video", 409);
      if (existing) updated++; else created++;
      await logActivity(brand._id, who(req), existing ? "video imported" : "created", video.code, video.title);
    }
    await logActivity(brand._id, who(req), "imported", `${created} new / ${updated} updated`, "calendar.json");
    return NextResponse.json({ brand: brand.slug, created, updated, total: videos.length });
  });
}

function validateVideo(value: unknown): { patch: Record<string, unknown>; error: string | null } {
  const patch: Record<string, unknown> = {};
  if (!record(value) || Object.keys(value).some((k) => !VIDEO_KEYS.includes(k))) return { patch, error: "invalid video fields" };
  const code = stringField(value.id, "video id", 100, true)!.toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,99}$/.test(code)) return { patch, error: "invalid video code" };
  patch.code = code;
  patch.title = stringField(value.title, "title", 2000, true);
  for (const key of VIDEO_TEXT) if (key in value) {
    if (key === "series" && value[key] === null) { patch.series = ""; continue; }
    if (typeof value[key] !== "string") return { patch, error: `${key} must be a string` };
    patch[key] = stringField(value[key], key, ["notes", "caption", "spoken", "assets_note", "goal"].includes(key) ? 20000 : 2000, key === "title");
  }
  if ("updated" in value) stringField(value.updated, "video.updated", 100);
  if ("facebook_footer" in value) stringField(value.facebook_footer, "facebook_footer", 2000);
  if ("date" in patch && patch.date !== "" && (typeof patch.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(patch.date) || !Number.isFinite(Date.parse(patch.date)) || new Date(patch.date).toISOString().slice(0, 10) !== patch.date)) return { patch, error: "date must be YYYY-MM-DD" };
  if ("status" in value) {
    if (typeof value.status !== "string" || !(STATUSES as readonly string[]).includes(value.status)) return { patch, error: "invalid video status" };
    patch.status = value.status;
  }
  if ("reactive" in value) {
    if (typeof value.reactive !== "boolean") return { patch, error: "reactive must be boolean" };
    patch.reactive = value.reactive;
  }
  if ("duration_s" in value) {
    if (typeof value.duration_s !== "number" || !Number.isFinite(value.duration_s) || value.duration_s < 0 || value.duration_s > 86400) return { patch, error: "duration_s must be between 0 and 86400" };
    patch.duration = value.duration_s;
  }
  if ("assets" in value) {
    if (!Array.isArray(value.assets) || value.assets.length > 500) return { patch, error: "assets must be an array of at most 500 strings" };
    patch.assets = value.assets.map((v) => stringField(v, "asset", 2000, true));
  }
  for (const [key, fields, max] of [["script", ["t", "screen", "motion", "audio"], 1000], ["platforms", ["name", "cut", "caption"], 20]] as const) {
    if (!(key in value)) continue;
    const list = value[key];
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

type Spec = string | { [key: string]: Spec } | Spec[];
const FIELDS: Record<string, Spec> = {
  name: "s", kind: "kind", status: "status", due: "s", constraint: "text", filmed_from: "s", notes: "text",
  contact: { address: "s", phone: "s", whatsapp: "s", email: "s", maps: "url", tagline: "s" },
  channels: [{ platform: "platform", handle: "s", url: "url", exists: "b", followers: "n", note: "s" }],
  pillars: [{ id: "s", name: "s", share: "s", color: "color", why: "text" }],
  formats: [{ id: "s", name: "s", min: "n", max: "n", hook_shape: "s", inputs: "s", effort: "s", platforms: ["s"], loop: "b", note: "s" }],
  slots: [{ n: "n", dow: "s", time: "s", pillar: "s", format: "s", dur: "n", series: "s" }],
  series: [{ id: "s", name: "s", slot: "s", pillar: "s", why: "text" }],
  setup: [{ id: "s", label: "s", due: "s", done: "b" }],
  months: [{ id: "s", label: "s", theme: "s", goal: "text", videos: ["s"] }],
  cadence: { videos_per_month: "n", per_week: "n", days: "s", rule: "text", buffer: "s", reactive: "text" },
  palette: { canvas: "color", ink: "color", accent: "color" },
  rules: ["text"], research: [{ title: "s", source: "source", body: "text" }],
};
function validateBrand(body: Record<string, unknown>) {
  let error: string | null = null;
  const invalid = (message: string) => { error ??= message; return undefined; };
  function check(value: unknown, spec: Spec, label: string): unknown {
    if (Array.isArray(spec)) {
      if (!Array.isArray(value) || value.length > 200) return invalid(`${label} must be an array of at most 200 entries`);
      return value.map((v, i) => check(v, spec[0], `${label}[${i}]`));
    }
    if (typeof spec === "object") {
      if (!record(value)) return invalid(`${label} must be an object`);
      const clean: Record<string, unknown> = {};
      for (const [key, v] of Object.entries(value)) {
        if (!Object.hasOwn(spec, key)) return invalid(`unknown ${label}.${key}`);
        const checked = check(v, spec[key], `${label}.${key}`);
        // Calendar month membership is validated metadata, not a writable model field.
        if (key !== "videos" || !label.startsWith("brand.months[")) clean[key] = checked;
      }
      if ("id" in spec && (typeof clean.id !== "string" || !clean.id.trim())) invalid(`${label}.id is required`);
      if ("platform" in spec && !("platform" in clean)) invalid(`${label}.platform is required`);
      return clean;
    }
    if (spec === "n") return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1000000 ? value : invalid(`${label} must be a finite number from 0 to 1000000`);
    if (spec === "b") return typeof value === "boolean" ? value : invalid(`${label} must be boolean`);
    if (typeof value !== "string") return invalid(`${label} must be a string`);
    const text = stringField(value, label, spec === "text" ? 20000 : 2000)!;
    if (spec === "url") return text === "" ? "" : safeUrl(text);
    if (spec === "source" && /^[a-z][a-z0-9+.-]*[\s\u0000-\u001f]*:/i.test(text.trim())) return safeUrl(text);
    if (spec === "color" && !/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/.test(text)) return invalid(`${label} must be a hex color`);
    const values = spec === "kind" ? ["client", "prospect", "internal"] : spec === "status" ? ["active", "paused", "closed"] : spec === "platform" ? PLATFORMS : null;
    if (values && !(values as readonly string[]).includes(text)) return invalid(`invalid ${label}`);
    return text;
  }
  const patch = check(body, FIELDS, "brand") as Record<string, unknown>;
  if ("name" in body) patch.name = stringField(body.name, "name", 200, true);
  return { patch, error };
}

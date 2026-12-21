import { NextResponse } from "next/server";
import { Brand, Video, Board, PLATFORMS, logActivity } from "@/lib/models";
import { withAuth, bad, who } from "@/lib/api";
import { brandFilter, requireBrandAccess } from "@/lib/auth";
import { readJson, stringField, safeUrl } from "@/lib/validation";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ slug: string }> };

export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { slug } = await params;
    const brand = await Brand.findOne({ slug, ...brandFilter() }).lean();
    if (!brand) return bad("no such brand", 404);
    const scope = { $and: [brandFilter("brand"), { brand: brand._id }] };
    const [videos, boards] = await Promise.all([
      Video.find(scope).sort({ date: 1, code: 1 }).limit(2000).lean(),
      Board.find(scope).select("name kind video updatedAt updatedBy").sort({ updatedAt: -1 }).limit(1000).lean(),
    ]);
    return NextResponse.json({ brand, videos, boards });
  });
}

export async function PATCH(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { slug } = await params;
    const key = { slug, ...brandFilter() };
    const prior = await Brand.findOne(key).lean();
    if (!prior) return bad("no such brand", 404);
    await requireBrandAccess(String(prior._id));
    const body = await readJson(req, Object.keys(FIELDS), 1_000_000);
    if (!Object.keys(body).length) return bad("at least one editable field is required");
    const result = validateBrand(body);
    if (result.error) return bad(result.error);
    const brand = await Brand.findOneAndUpdate(key, { $set: result.patch }, { new: true, runValidators: true }).lean();
    if (!brand) return bad("no such brand", 404);
    await logActivity(brand._id, who(req), "brand updated", brand.slug, Object.keys(body).join(", "));
    return NextResponse.json(brand);
  });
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
  months: [{ id: "s", label: "s", theme: "s", goal: "text" }],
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
      if (!value || typeof value !== "object" || Array.isArray(value)) return invalid(`${label} must be an object`);
      const clean: Record<string, unknown> = {};
      for (const [key, v] of Object.entries(value)) {
        if (!Object.hasOwn(spec, key)) return invalid(`unknown ${label}.${key}`);
        clean[key] = check(v, spec[key], `${label}.${key}`);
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

import { NextResponse } from "next/server";
import { Brand, Video, PLATFORMS, logActivity } from "@/lib/models";
import { withAuth, bad, who } from "@/lib/api";
import { brandFilter, requireOwner } from "@/lib/auth";
import { readJson, stringField, safeUrl } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withAuth(req, async () => {
    const brands = await Brand.find(brandFilter()).sort({ kind: 1, name: 1 }).limit(1000).lean();
    const counts = await Video.aggregate([
      { $match: { $and: [brandFilter("brand"), { brand: { $in: brands.map((b) => b._id) } }] } },
      { $group: { _id: "$brand", total: { $sum: 1 }, posted: { $sum: { $cond: [{ $eq: ["$status", "posted"] }, 1, 0] } } } },
    ]);
    const byId = Object.fromEntries(counts.map((c) => [String(c._id), c]));
    return NextResponse.json(brands.map((b) => ({ ...b, videoCount: byId[String(b._id)]?.total ?? 0, postedCount: byId[String(b._id)]?.posted ?? 0 })));
  });
}

export async function POST(req: Request) {
  return withAuth(req, async () => {
    await requireOwner();
    const body = await readJson(req, ["slug", ...Object.keys(FIELDS)], 1_000_000);
    const name = stringField(body.name, "name", 200, true)!;
    const input = "slug" in body ? stringField(body.slug, "slug", 100, true)! : name;
    const slug = input.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
    if (!slug) return bad("could not derive a slug");
    const { slug: _slug, ...fields } = body;
    const result = validateBrand(fields);
    if (result.error) return bad(result.error);
    if (await Brand.exists({ slug, ...brandFilter() })) return bad(`a brand with slug "${slug}" already exists`, 409);
    const brand = await Brand.create({ ...result.patch, name, slug, cadence: result.patch.cadence ?? { videos_per_month: 8, per_week: 2, days: "Tuesday 19:30, Friday 20:00" } });
    await logActivity(brand._id, who(req), "brand created", brand.slug, brand.name);
    return NextResponse.json(brand, { status: 201 });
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

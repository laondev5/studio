import { NextResponse } from "next/server";
import { Brand, logActivity } from "@/lib/models";
import { withAuth, bad, who } from "@/lib/api";
import { brandFilter, requireBrandAccess } from "@/lib/auth";
import { readJson, stringField } from "@/lib/validation";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ slug: string }> };

export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { slug } = await params;
    const brand = await Brand.findOne({ slug, ...brandFilter() }).select("setup name").lean();
    if (!brand) return bad("brand not found", 404);
    return NextResponse.json(brand.setup || []);
  });
}

/** Toggle one pre-flight item or replace a validated list. */
export async function POST(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { slug } = await params;
    const brand = await Brand.findOne({ slug, ...brandFilter() });
    if (!brand) return bad("brand not found", 404);
    await requireBrandAccess(String(brand._id));
    const body = await readJson(req, ["id", "done", "label", "items"], 500000);
    if ("items" in body) {
      if (Object.keys(body).some((k) => k !== "items")) return bad("choose items or a single id, not both");
      if (!Array.isArray(body.items) || body.items.length > 200) return bad("items must be an array of at most 200 objects");
      const items: { id: string; label: string; due: string; done: boolean }[] = [];
      for (const item of body.items) {
        if (!item || typeof item !== "object" || Array.isArray(item) || Object.keys(item).some((k) => !["id", "label", "due", "done"].includes(k))) return bad("invalid setup item");
        if ("done" in item && typeof item.done !== "boolean") return bad("done must be boolean");
        items.push({ id: stringField(item.id, "id", 100, true)!, label: stringField(item.label, "label", 2000, true)!, due: "due" in item ? stringField(item.due, "due", 200)! : "", done: item.done ?? false });
      }
      if (new Set(items.map((s) => s.id)).size !== items.length) return bad("setup ids must be unique");
      brand.set("setup", items);
    } else {
      const id = stringField(body.id, "id", 100, true);
      if (typeof body.done !== "boolean") return bad("done must be boolean");
      const item = brand.setup.find((s) => s.id === id);
      if (!item) return bad("no such setup item", 404);
      item.done = body.done;
      if ("label" in body) item.label = stringField(body.label, "label", 2000, true);
    }
    await brand.save();
    await logActivity(brand._id, who(req), "setup", typeof body.id === "string" ? body.id : "list", "items" in body ? "replaced list" : body.done ? "checked" : "unchecked");
    return NextResponse.json(brand.setup);
  });
}

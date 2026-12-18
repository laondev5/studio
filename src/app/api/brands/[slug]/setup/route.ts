import { NextResponse } from "next/server";
import { Brand, logActivity } from "@/lib/models";
import { withDb, bad, who } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { slug } = await params;
  return withDb(async () => {
    const brand = await Brand.findOne({ slug }).select("setup name").lean();
    if (!brand) return bad("brand not found", 404);
    return NextResponse.json(brand.setup || []);
  });
}

/** Toggles one pre-flight item, or replaces the whole list. */
export async function POST(req: Request, { params }: Ctx) {
  const { slug } = await params;
  const body = await req.json().catch(() => null);
  if (!body) return bad("expected a json body");

  return withDb(async () => {
    const brand = await Brand.findOne({ slug });
    if (!brand) return bad("brand not found", 404);

    if (Array.isArray(body.items)) {
      brand.setup = body.items;
    } else if (body.id) {
      const item = brand.setup.find((s: any) => s.id === body.id);
      if (!item) return bad(`no setup item ${body.id}`, 404);
      item.done = body.done !== false;
      if (body.label) item.label = body.label;
    } else {
      return bad("expected { id, done } or { items }");
    }

    await brand.save();
    await logActivity(brand._id, who(req), "setup", body.id || "list", body.done === false ? "unchecked" : "checked");
    return NextResponse.json(brand.setup);
  });
}

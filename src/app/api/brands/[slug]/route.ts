import { NextResponse } from "next/server";
import { Brand, Video, Board } from "@/lib/models";
import { withDb, bad } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { slug } = await params;
  return withDb(async () => {
    const brand = await Brand.findOne({ slug }).lean();
    if (!brand) return bad("no such brand", 404);
    const [videos, boards] = await Promise.all([
      Video.find({ brand: brand._id }).sort({ date: 1, code: 1 }).lean(),
      Board.find({ brand: brand._id }).sort({ updatedAt: -1 }).lean(),
    ]);
    return NextResponse.json({ brand, videos, boards });
  });
}

export async function PATCH(req: Request, { params }: Ctx) {
  const { slug } = await params;
  const patch = await req.json().catch(() => null);
  if (!patch || typeof patch !== "object") return bad("body required");
  delete patch.slug;
  delete patch._id;
  return withDb(async () => {
    const brand = await Brand.findOneAndUpdate({ slug }, patch, { new: true, runValidators: true }).lean();
    if (!brand) return bad("no such brand", 404);
    return NextResponse.json(brand);
  });
}

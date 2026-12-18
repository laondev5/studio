import { NextResponse } from "next/server";
import { Brand, Board, logActivity } from "@/lib/models";
import { withDb, bad, who } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { slug } = await params;
  return withDb(async () => {
    const brand = await Brand.findOne({ slug }).lean();
    if (!brand) return bad("no such brand", 404);
    const boards = await Board.find({ brand: brand._id })
      .select("name kind video updatedAt updatedBy")
      .sort({ updatedAt: -1 }).lean();
    return NextResponse.json(boards);
  });
}

export async function POST(req: Request, { params }: Ctx) {
  const { slug } = await params;
  const body = await req.json().catch(() => ({}));
  return withDb(async () => {
    const brand = await Brand.findOne({ slug }).lean();
    if (!brand) return bad("no such brand", 404);
    const board = await Board.create({
      brand: brand._id,
      name: body.name || "New board",
      kind: body.kind || "planning",
      video: body.video || null,
      updatedBy: who(req),
    });
    await logActivity(brand._id, who(req), "board created", board.name, board.kind);
    return NextResponse.json(board, { status: 201 });
  });
}

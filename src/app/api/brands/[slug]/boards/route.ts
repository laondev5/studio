import { NextResponse } from "next/server";
import { Brand, Board, Video, logActivity } from "@/lib/models";
import { withAuth, bad, who } from "@/lib/api";
import { brandFilter, requireBrandAccess } from "@/lib/auth";
import { readJson, objectId, stringField } from "@/lib/validation";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ slug: string }> };
const KINDS = ["storyboard", "planning", "campaign", "moodboard"] as const;

export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { slug } = await params;
    const brand = await Brand.findOne({ slug, ...brandFilter() }).lean();
    if (!brand) return bad("no such brand", 404);
    const boards = await Board.find({ $and: [brandFilter("brand"), { brand: brand._id }] })
      .select("name kind video updatedAt updatedBy").sort({ updatedAt: -1 }).limit(1000).lean();
    return NextResponse.json(boards);
  });
}

export async function POST(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { slug } = await params;
    const brand = await Brand.findOne({ slug, ...brandFilter() }).lean();
    if (!brand) return bad("no such brand", 404);
    await requireBrandAccess(String(brand._id));
    const body = await readJson(req, ["name", "kind", "video"], 16000);
    const name = "name" in body ? stringField(body.name, "name", 200, true) : "New board";
    const kind = "kind" in body ? body.kind : "planning";
    if (typeof kind !== "string" || !(KINDS as readonly string[]).includes(kind)) return bad("invalid board kind");
    const video = "video" in body && body.video !== null ? objectId(body.video) : null;
    if (video && !await Video.exists({ _id: video, $and: [brandFilter("brand"), { brand: brand._id }] })) return bad("no such video for this brand", 404);
    const board = await Board.create({ brand: brand._id, name, kind: kind as (typeof KINDS)[number], video, updatedBy: who(req) });
    await logActivity(brand._id, who(req), "board created", board.name, board.kind);
    return NextResponse.json(board, { status: 201 });
  });
}

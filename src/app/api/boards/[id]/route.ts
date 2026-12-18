import { NextResponse } from "next/server";
import { Board, Brand, Video, logActivity } from "@/lib/models";
import { withDb, bad, who } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  return withDb(async () => {
    const board = await Board.findById(id).populate("video", "code title status script").lean();
    if (!board) return bad("no such board", 404);
    const brand = await Brand.findById(board.brand).lean();
    const videos = await Video.find({ brand: board.brand }).sort({ date: 1 })
      .select("code title date pillar status format duration").lean();
    return NextResponse.json({ board, brand, video: board.video || null, videos });
  });
}

/** Saves the Excalidraw scene verbatim. Called on a debounce from the canvas. */
export async function PUT(req: Request, { params }: Ctx) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (!body || !Array.isArray(body.elements)) return bad("elements[] required");
  return withDb(async () => {
    const board = await Board.findById(id);
    if (!board) return bad("no such board", 404);
    if (body.expectedAt && board.updatedAt.toISOString() !== body.expectedAt) return bad("the board changed — reload before saving", 409);
    board.elements = body.elements;
    board.appState = sanitizeState(body.appState) ?? board.appState;
    board.files = body.files || board.files;
    board.updatedBy = who(req);
    await board.save();
    return NextResponse.json({ ok: true, count: body.elements.length, at: board.updatedAt });
  });
}

/* navigator.sendBeacon cannot set headers, so the same scene arrives as a POST. */
export async function POST(req: Request, ctx: Ctx) { return PUT(req, ctx) }

const SCRIB = /^(theme|viewModeEnabled|currentItemStrokeColor|currentItemBackgroundColor|currentItemRoughness|currentItemStrokeWidth|currentItemFontSize|currentItemFontFamily)$/;
function sanitizeState(s: any) {
  if (!s || typeof s !== "object") return null;
  return Object.fromEntries(Object.entries(s).filter(([k]) => SCRIB.test(k)));
}

export async function PATCH(req: Request, { params }: Ctx) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (!body) return bad("body required");
  const patch: Record<string, unknown> = {};
  for (const k of ["name", "kind", "video"]) if (k in body) patch[k] = body[k];
  patch.updatedBy = who(req);
  return withDb(async () => {
    const board = await Board.findByIdAndUpdate(id, patch, { new: true }).lean();
    return board ? NextResponse.json(board) : bad("no such board", 404);
  });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { id } = await params;
  return withDb(async () => {
    const board = await Board.findByIdAndDelete(id);
    if (!board) return bad("no such board", 404);
    await logActivity(board.brand, "abraham", "board deleted", board.name);
    return NextResponse.json({ deleted: board.name });
  });
}

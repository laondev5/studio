import { NextResponse } from "next/server";
import { Board, Video, Brand } from "@/lib/models";
import { withDb, bad, who } from "@/lib/api";
import { storyboardScene, planningScene } from "@/lib/board-elements";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Fills a board from real records instead of an empty canvas:
 *   { video: "TC-2701-01" }  → one frame per beat, arrows between them, CTA last
 *   { planning: true }       → pillar columns with every video as a sticky
 */
export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  return withDb(async () => {
    const board = await Board.findById(id);
    if (!board) return bad("no such board", 404);
    const brand = await Brand.findById(board.brand).lean();
    if (!brand) return bad("board has no brand", 404);

    if (board.elements.length && !body.replace) return bad("this board already has a scene — send replace:true to replace it");
    let scene: { elements: Record<string, unknown>[] };
    if (body.planning) {
      const videos = await Video.find({ brand: brand._id }).select("code title pillar date status").lean();
      scene = planningScene(
        { name: brand.name, accent: brand.palette?.accent },
        (brand.pillars || []).map((p) => ({ id: p.id, name: p.name || p.id, color: p.color || "#8a8a92" })),
        videos.map((v) => ({ code: v.code, title: v.title, pillar: v.pillar, date: v.date, status: v.status })),
      );
    } else {
      const video = body.video
        ? await Video.findOne({ brand: brand._id, code: String(body.video).toUpperCase() }).lean()
        : board.video ? await Video.findOne({ _id: board.video, brand: brand._id }).lean() : null;
      if (!video) return bad("no such video for this board");
      scene = storyboardScene({
        code: video.code, title: video.title, hook: video.hook || undefined,
        duration: video.duration ?? undefined, format: video.format || undefined,
        script: (video.script || []).map((b: any) => ({ t: b.t || "", screen: b.screen || "", motion: b.motion || "", audio: b.audio || "" })),
        cta: video.cta || undefined, accent: brand.palette?.accent,
      });
      board.video = video._id as never;
    }

    board.elements = scene.elements;
    board.updatedBy = who(req);
    await board.save();
    return NextResponse.json({ ok: true, elements: scene.elements, count: scene.elements.length, name: board.name, at: board.updatedAt });
  });
}

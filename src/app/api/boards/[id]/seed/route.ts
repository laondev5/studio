import { NextResponse } from "next/server";
import { Board, Video, Brand, logActivity } from "@/lib/models";
import { withAuth, bad, who } from "@/lib/api";
import { brandFilter, requireBrandAccess } from "@/lib/auth";
import { readJson, objectId, stringField } from "@/lib/validation";
import { storyboardScene, planningScene } from "@/lib/board-elements";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** Builds a scene from same-brand records, never silently replacing a changed board. */
export async function POST(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const key = { _id: objectId(id), ...brandFilter("brand") };
    const board = await Board.findOne(key).lean();
    if (!board) return bad("no such board", 404);
    await requireBrandAccess(String(board.brand));
    const body = await readJson(req, ["video", "planning", "replace", "expectedAt"], 16000);
    for (const field of ["planning", "replace"]) if (field in body && typeof body[field] !== "boolean") return bad(`${field} must be boolean`);
    if ("expectedAt" in body && !validTimestamp(body.expectedAt)) return bad("expectedAt must be a valid ISO timestamp");
    if (board.elements?.length) {
      if (body.replace !== true) return bad("this board already has a scene — send replace:true and expectedAt to replace it", 409);
      if (!validTimestamp(body.expectedAt)) return bad("expectedAt is required to replace a scene");
    }
    if (body.planning === true && "video" in body) return bad("choose planning or video, not both");
    const brand = await Brand.findOne({ $and: [brandFilter(), { _id: board.brand }] }).lean();
    if (!brand) return bad("board has no brand", 404);
    const scope = { $and: [brandFilter("brand"), { brand: board.brand }] };
    let scene: { elements: Record<string, unknown>[] };
    const patch: Record<string, unknown> = { updatedBy: who(req) };
    if (body.planning === true) {
      const videos = await Video.find(scope).select("code title pillar date status").limit(2000).lean();
      scene = planningScene(
        { name: brand.name, accent: brand.palette?.accent },
        (brand.pillars || []).map((p) => ({ id: p.id, name: p.name || p.id, color: p.color || "#8a8a92" })),
        videos.map((v) => ({ code: v.code, title: v.title, pillar: v.pillar, date: v.date, status: v.status })),
      );
    } else {
      const video = "video" in body
        ? await Video.findOne({ ...scope, code: stringField(body.video, "video code", 100, true)!.toUpperCase() }).lean()
        : board.video ? await Video.findOne({ ...scope, _id: board.video }).lean() : null;
      if (!video) return bad("no such video for this board", 404);
      if (video.script.length > 1000) return bad("video beat sheet exceeds the scene limit");
      scene = storyboardScene({
        code: video.code, title: video.title, hook: video.hook || undefined,
        duration: video.duration ?? undefined, format: video.format || undefined,
        script: (video.script || []).map((b) => ({ t: b.t || "", screen: b.screen || "", motion: b.motion || "", audio: b.audio || "" })),
        cta: video.cta || undefined, accent: brand.palette?.accent,
      });
      patch.video = video._id;
    }
    if (scene.elements.length > 10000 || Buffer.byteLength(JSON.stringify(scene), "utf8") > 4_000_000) return bad("generated scene exceeds the board budget");
    patch.elements = scene.elements;
    patch.updatedAt = new Date(Math.max(Date.now(), board.updatedAt.getTime() + 1));
    const expectedAt = validTimestamp(body.expectedAt) ? new Date(body.expectedAt) : board.updatedAt;
    const saved = await Board.findOneAndUpdate({ ...key, updatedAt: expectedAt }, { $set: patch }, { new: true, runValidators: true, timestamps: false }).lean();
    if (!saved) return bad("the board changed — reload before seeding", 409);
    await logActivity(saved.brand, who(req), "board seeded", saved.name, `${scene.elements.length} elements`);
    return NextResponse.json({ ok: true, elements: scene.elements, count: scene.elements.length, name: saved.name, at: saved.updatedAt });
  });
}

function validTimestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value.replace(/Z$/, value.includes(".") ? "Z" : ".000Z");
}

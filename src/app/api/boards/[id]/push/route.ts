import { NextResponse } from "next/server";
import { Board, Video, logActivity } from "@/lib/models";
import { withAuth, bad, who } from "@/lib/api";
import { brandFilter, requireBrandAccess } from "@/lib/auth";
import { readJson, objectId } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Reads the scene back into the plan: the outlined cards, in left-to-right order, joined by
 * the arrows the user drew between them. `notes` appends an outline line; `beats` writes the
 * card text into the video's beat sheet (only when asked to overwrite).
 */
export async function POST(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const board = await Board.findOne({ _id: objectId(id), ...brandFilter("brand") });
    if (!board) return bad("no such board", 404);
    await requireBrandAccess(String(board.brand));
    const body = await readJson(req, ["mode", "force"], 16000);
    if ("mode" in body && body.mode !== "notes" && body.mode !== "beats") return bad("mode must be notes or beats");
    if ("force" in body && typeof body.force !== "boolean") return bad("force must be boolean");
    const mode = body.mode === "beats" ? "beats" : "notes";
    if (!board.video) return bad("this board is not tied to a video");
    const video = await Video.findOne({ _id: board.video, $and: [brandFilter("brand"), { brand: board.brand }] });
    if (!video) return bad("linked video is gone", 404);
    if (!Array.isArray(board.elements) || board.elements.length > 10000) return bad("board scene exceeds the element limit");

    const els = (board.elements || []).filter((e: any) => e && typeof e === "object" && !Array.isArray(e)) as any[];
    const byId = Object.fromEntries(els.map((e) => [e.id, e]));
    const label = (e: any) => {
      const bound = (Array.isArray(e.boundElements) ? e.boundElements : []).map((b: any) => b && byId[b.id]).filter((t: any) => t && t.type === "text");
      return bound.map((t: any) => String(t.text || "").trim()).filter(Boolean).join("\n");
    };

    const cards = els
      .filter((e) => !e.isDeleted && e.type === "rectangle" && label(e))
      .sort((a, b) => (Math.round(a.x / 40) - Math.round(b.x / 40)) || (a.y - b.y))
      .map((e) => ({ id: e.id, x: e.x, y: e.y, text: label(e) }));

    const links = els
      .filter((e) => !e.isDeleted && e.type === "arrow" && e.startBinding?.elementId && e.endBinding?.elementId)
      .map((e) => `${short(byId[e.startBinding.elementId] ? label(byId[e.startBinding.elementId]) : "?")} → ${short(byId[e.endBinding.elementId] ? label(byId[e.endBinding.elementId]) : "?")}`);

    const TIME = /^\s*[~≈]?\s*(\d+(\.\d+)?\s*[-–—]\s*\d+(\.\d+)?|\d+(\.\d+)?s?|end|start|open|build|cta)\s*$/i;
    const beats: { t: string; screen: string }[] = cards.map((c: { text: string }) => {
      const lines = c.text.split("\n").map((l: string) => l.trim()).filter(Boolean);
      const hasTime = lines.length > 1 && TIME.test(lines[0]);
      return { t: hasTime ? lines[0] : "", screen: (hasTime ? lines.slice(1) : lines).join(" ") };
    }).filter((b) => b.screen);

    if (!beats.length) return bad("no labelled cards with text found on the board");

    if (mode === "notes") {
      const outline = beats.map((b, i) => `${i + 1}. ${b.t ? b.t + " — " : ""}${b.screen}`).join(" ");
      const arrowLine = links.length ? ` Links: ${links.slice(0, 8).join("; ")}.` : "";
      const stamp = `[board ${new Date().toISOString().slice(0, 10)}]`;
      const cleaned = String(video.notes || "").split("\n").filter((l: string) => !l.startsWith(stamp)).join("\n").trim();
      video.notes = [cleaned, `${stamp} ${outline}${arrowLine}`].filter(Boolean).join("\n");
    } else {
      if (video.script.length && !body.force) {
        return bad(`the video already has a ${video.script.length}-beat sheet — send force:true to replace it`);
      }
      video.set("script", beats.map((b) => ({ t: b.t, screen: b.screen, motion: "", audio: "" })));
    }

    const from = video.status;
    if (mode === "beats" && from === "planned") video.status = "briefed";
    if (beats.length > 1000 || beats.some((b) => b.t.length > 2000 || b.screen.length > 20000) || (mode === "notes" && String(video.notes || "").length > 20000)) return bad("outline exceeds the video content limits");
    const patch = mode === "notes"
      ? { notes: video.notes, status: video.status, updatedBy: who(req) }
      : { script: video.script, status: video.status, updatedBy: who(req) };
    const saved = await Video.findOneAndUpdate(
      { _id: video._id, updatedAt: video.updatedAt, $and: [brandFilter("brand"), { brand: board.brand }] },
      { $set: patch }, { new: true, runValidators: true },
    ).lean();
    if (!saved) return bad("the video changed — reload before pushing", 409);
    await logActivity(board.brand, who(req), `board → ${mode}`, saved.code, `${beats.length} beats`);
    return NextResponse.json({
      video: video.code, beats: beats.length, links: links.length, status: video.status,
      from, status_changed: from !== video.status,
    });
  });
}

const short = (s: string) => (s || "").replace(/\s+/g, " ").slice(0, 26);

import { NextResponse } from "next/server";
import { Board, Brand, Video, Media, logActivity } from "@/lib/models";
import { withAuth, bad, who } from "@/lib/api";
import { Campaign } from "@/lib/campaign-models";
import { brandFilter, requireBrandAccess, requireOwner } from "@/lib/auth";
import { readJson, objectId, stringField, safeUrl } from "@/lib/validation";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
const KINDS = ["storyboard", "planning", "campaign", "moodboard"];
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const board = await Board.findOne({ _id: objectId(id), ...brandFilter("brand") }).lean();
    if (!board) return bad("no such board", 404);
    const brand = await Brand.findOne({ $and: [brandFilter(), { _id: board.brand }] }).lean();
    if (!brand) return bad("no such brand", 404);
    const [video, videos] = await Promise.all([
      board.video ? Video.findOne({ _id: board.video, $and: [brandFilter("brand"), { brand: board.brand }] })
        .select("code title status script").lean() : null,
      Video.find({ $and: [brandFilter("brand"), { brand: board.brand }] }).sort({ date: 1 }).limit(2000)
        .select("code title date pillar status format duration").lean(),
    ]);
    return NextResponse.json({ board: { ...board, video }, brand, video, videos });
  });
}

/** Atomic scene saves require the timestamp returned by GET or the previous save. */
export async function PUT(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const key = { _id: objectId(id), ...brandFilter("brand") };
    const board = await Board.findOne(key).lean();
    if (!board) return bad("no such board", 404);
    await requireBrandAccess(String(board.brand));
    const body = await readJson(req, ["elements", "appState", "files", "expectedAt"]);
    if (!validTimestamp(body.expectedAt)) return bad("expectedAt must be a valid ISO timestamp");
    if (Date.parse(body.expectedAt) !== board.updatedAt.getTime()) return bad("the board changed — reload before saving", 409);
    if (!Array.isArray(body.elements) || body.elements.length > 10000 || !body.elements.every(record)) {
      return bad("elements must contain at most 10000 objects");
    }
    for (const element of body.elements) {
      if (element.link !== undefined && element.link !== null && element.link !== "") safeUrl(element.link);
    }
    const patch: Record<string, unknown> = { elements: body.elements, updatedBy: who(req), updatedAt: new Date(Math.max(Date.now(), board.updatedAt.getTime() + 1)) };
    if ("appState" in body) {
      if (!record(body.appState)) return bad("appState must be an object");
      const state = sanitizeState(body.appState);
      if (!state) return bad("invalid appState values");
      patch.appState = state;
    }
    if ("files" in body) {
      const error = await validateFiles(body.files, board.files, String(board.brand));
      if (error) return bad(error);
      patch.files = body.files;
    }
    const saved = await Board.findOneAndUpdate(
      { ...key, updatedAt: new Date(body.expectedAt) }, { $set: patch }, { new: true, runValidators: true, timestamps: false },
    ).lean();
    if (!saved) return bad("the board changed — reload before saving", 409);
    await logActivity(saved.brand, who(req), "board saved", saved.name, `${body.elements.length} elements`);
    return NextResponse.json({ ok: true, count: body.elements.length, at: saved.updatedAt });
  });
}

// POST shares the same authentication, CSRF and concurrency requirements as PUT.
export async function POST(req: Request, ctx: Ctx) { return PUT(req, ctx); }

function validTimestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value.replace(/Z$/, value.includes(".") ? "Z" : ".000Z");
}

const SCRIB = /^(theme|viewModeEnabled|viewBackgroundColor|scrollX|scrollY|zoom|currentItemStrokeColor|currentItemBackgroundColor|currentItemRoughness|currentItemStrokeWidth|currentItemFontSize|currentItemFontFamily)$/;
function sanitizeState(s: Record<string, unknown>) {
  const entries = Object.entries(s).filter(([k]) => SCRIB.test(k));
  for (const [key, value] of entries) {
    if (key === "zoom") { if (!record(value) || Object.keys(value).some(k => k !== "value") || typeof value.value !== "number" || !Number.isFinite(value.value) || value.value < 0.1 || value.value > 30) return null; continue; }
    if (key === "scrollX" || key === "scrollY") { if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e9) return null; continue; }
    if (key === "theme" && (typeof value !== "string" || !["light", "dark"].includes(value))) return null;
    if (key === "viewModeEnabled" && typeof value !== "boolean") return null;
    if (key.includes("Color") && (typeof value !== "string" || value.length > 100)) return null;
    if (!key.includes("Color") && key !== "theme" && key !== "viewModeEnabled"
      && (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1000)) return null;
  }
  return Object.fromEntries(entries);
}

/** New files are raster images only; unchanged legacy embedded files remain editable. */
async function validateFiles(value: unknown, previous: unknown, brand: string): Promise<string | null> {
  if (!record(value) || Object.keys(value).length > 1000) return "files must be an object with at most 1000 entries";
  const old = record(previous) ? previous : {};
  let newBytes = 0;
  for (const [id, file] of Object.entries(value)) {
    if (!id || id.length > 200 || ["__proto__", "constructor", "prototype"].includes(id)) return "invalid file id";
    if (Object.hasOwn(old, id) && JSON.stringify(file) === JSON.stringify(old[id])) continue;
    newBytes += Buffer.byteLength(JSON.stringify(file), "utf8");
    if (newBytes > 3_500_000) return "new files exceed the 3500000-byte budget";
    if (!record(file)) return "each new file must be an object";
    if (Object.keys(file).some((k) => !["id", "dataURL", "mimeType", "created", "lastRetrieved", "version"].includes(k))) return "invalid new file fields";
    if (file.id !== id || typeof file.dataURL !== "string" || typeof file.mimeType !== "string") return "invalid new image file";
    if (!["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"].includes(file.mimeType)) return "new files must be raster images";
    const prefix = `data:${file.mimeType};base64,`;
    if (file.dataURL.startsWith("data:")) {
      if (!file.dataURL.startsWith(prefix) || !/^[A-Za-z0-9+/]+={0,2}$/.test(file.dataURL.slice(prefix.length))) return "invalid embedded raster image";
    } else if (/^\/api\/media\/[a-f\d]{24}$/i.test(file.dataURL)) {
      const image = await Media.findOne({ _id: objectId(file.dataURL.slice("/api/media/".length)), brand: objectId(brand) }).select("mime").lean();
      if (image?.mime !== file.mimeType) return "no such image of this type for this brand";
    } else safeUrl(file.dataURL);
    for (const field of ["created", "lastRetrieved", "version"]) {
      if (field in file && (typeof file[field] !== "number" || !Number.isFinite(file[field]) || (file[field] as number) < 0)) return "invalid file metadata";
    }
  }
  return null;
}

export async function PATCH(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const key = { _id: objectId(id), ...brandFilter("brand") };
    const board = await Board.findOne(key).lean();
    if (!board) return bad("no such board", 404);
    await requireBrandAccess(String(board.brand));
    const body = await readJson(req, ["name", "kind", "video"]);
    if (!Object.keys(body).length) return bad("at least one editable field is required");
    const patch: Record<string, unknown> = { updatedBy: who(req) };
    if ("name" in body) patch.name = stringField(body.name, "name", 200, true);
    if ("kind" in body) {
      if (typeof body.kind !== "string" || !KINDS.includes(body.kind)) return bad("invalid board kind");
      patch.kind = body.kind;
    }
    if ("video" in body) {
      patch.video = body.video === null ? null : objectId(body.video);
      if (patch.video && !await Video.exists({ _id: patch.video, $and: [brandFilter("brand"), { brand: board.brand }] })) return bad("no such video for this brand", 404);
    }
    const saved = await Board.findOneAndUpdate(key, { $set: patch }, { new: true, runValidators: true }).lean();
    if (!saved) return bad("no such board", 404);
    await logActivity(saved.brand, who(req), "board updated", saved.name, Object.keys(body).join(", "));
    return NextResponse.json(saved);
  });
}

export async function DELETE(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    await requireOwner();
    const { id } = await params;
    if (await Campaign.exists({ board: objectId(id), ...brandFilter("brand") })) return bad("campaign boards cannot be deleted while linked to a campaign", 409);
    const board = await Board.findOneAndDelete({ _id: objectId(id), ...brandFilter("brand") });
    if (!board) return bad("no such board", 404);
    await logActivity(board.brand, who(req), "board deleted", board.name);
    return NextResponse.json({ deleted: board.name });
  });
}

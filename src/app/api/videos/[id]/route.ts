import { NextResponse } from "next/server";
import { isValidObjectId } from "mongoose";
import { Video, logActivity } from "@/lib/models";
import { withDb, bad, who } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const find = (id: string) =>
  isValidObjectId(id) ? Video.findById(id) : Video.findOne({ code: id.toUpperCase() });

export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  return withDb(async () => {
    const video = await find(id).lean();
    return video ? NextResponse.json(video) : bad("no such video", 404);
  });
}

export async function PATCH(req: Request, { params }: Ctx) {
  const { id } = await params;
  const patch = await req.json().catch(() => null);
  if (!patch || typeof patch !== "object") return bad("body required");
  delete patch._id;
  delete patch.brand;
  return withDb(async () => {
    const video = await find(id);
    if (!video) return bad("no such video", 404);
    const statusChanged = patch.status && patch.status !== video.status;
    Object.assign(video, patch, { updatedBy: who(req) });
    await video.save();
    if (statusChanged) await logActivity(video.brand, who(req), `status → ${patch.status}`, video.code, video.title);
    return NextResponse.json(video.toJSON());
  });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { id } = await params;
  return withDb(async () => {
    const video = await find(id);
    if (!video) return bad("no such video", 404);
    await video.deleteOne();
    await logActivity(video.brand, "abraham", "deleted", video.code, video.title);
    return NextResponse.json({ deleted: video.code });
  });
}

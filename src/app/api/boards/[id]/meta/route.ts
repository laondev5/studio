import { NextResponse } from "next/server";
import { Board } from "@/lib/models";
import { withAuth, bad } from "@/lib/api";
import { brandFilter } from "@/lib/auth";
import { objectId } from "@/lib/validation";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** Cheap, scoped staleness check for an open canvas. */
export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { id } = await params;
    const board = await Board.findOne({ _id: objectId(id), ...brandFilter("brand") })
      .select("name updatedAt updatedBy").lean();
    if (!board) return bad("no such board", 404);
    return NextResponse.json({ name: board.name, updatedAt: board.updatedAt, updatedBy: board.updatedBy });
  });
}

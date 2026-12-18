import { NextResponse } from "next/server";
import { Board } from "@/lib/models";
import { withDb, bad } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Cheap staleness check the canvas polls, so an agent edit never silently overwrites an open board. */
export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  return withDb(async () => {
    const board = await Board.findById(id).select("name updatedAt updatedBy").lean();
    if (!board) return bad("no such board", 404);
    return NextResponse.json({ name: board.name, updatedAt: board.updatedAt, updatedBy: board.updatedBy });
  });
}

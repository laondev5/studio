import { Brand, Video } from "@/lib/models";
import { withDb, bad } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

const COLS = ["code", "date", "day", "time", "month", "title", "pillar", "series", "format", "duration", "status", "hook", "caption", "cta", "composition", "output", "notes"];
const cell = (v: any) => `"${String(v ?? "").replace(/"/g, '""').replace(/\n/g, " ⏎ ")}"`;

/** Same CSV shape the file-based dashboard exported, so the client-facing sheet is unchanged. */
export async function GET(req: Request, { params }: Ctx) {
  const { slug } = await params;
  const month = new URL(req.url).searchParams.get("month") || "";

  return withDb(async () => {
    const brand = await Brand.findOne({ slug }).lean();
    if (!brand) return bad("brand not found", 404);
    const vids = await Video.find({ brand: brand._id, ...(month ? { month } : {}) }).sort({ date: 1 }).lean();
    const head = "Code,Date,Day,Time,Month,Title,Pillar,Series,Format,Length s,Status,Hook,Caption,CTA,Composition,Output,Notes";
    const rows = vids.map((v: any) => COLS.map((c) => cell(v[c])).join(","));
    return new Response([head, ...rows].join("\r\n"), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${slug}-${month || "all"}.csv"`,
      },
    });
  });
}

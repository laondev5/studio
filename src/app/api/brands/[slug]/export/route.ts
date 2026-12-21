import { Brand, Video } from "@/lib/models";
import { withAuth, bad } from "@/lib/api";
import { brandFilter } from "@/lib/auth";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ slug: string }> };
const COLS = ["code", "date", "day", "time", "month", "title", "pillar", "series", "format", "duration", "status", "hook", "caption", "cta", "composition", "output", "notes"];
const cell = (v: unknown) => {
  let value = String(v ?? "").replace(/\r?\n/g, " ⏎ ");
  if (/^\s*[=+@-]/.test(value) || /^[\t\r]/.test(value)) value = `'${value}`;
  return `"${value.replace(/"/g, '""')}"`;
};

/** Scoped CSV export; cells cannot execute spreadsheet formulas. */
export async function GET(req: Request, { params }: Ctx) {
  return withAuth(req, async () => {
    const { slug } = await params;
    const month = new URL(req.url).searchParams.get("month");
    if (month !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return bad("month must be YYYY-MM");
    const brand = await Brand.findOne({ slug, ...brandFilter() }).lean();
    if (!brand) return bad("brand not found", 404);
    const videos = await Video.find({ $and: [brandFilter("brand"), { brand: brand._id }], ...(month ? { month } : {}) }).sort({ date: 1 }).limit(2000).lean();
    const head = "Code,Date,Day,Time,Month,Title,Pillar,Series,Format,Length s,Status,Hook,Caption,CTA,Composition,Output,Notes";
    const rows = videos.map((v) => COLS.map((c) => cell((v as unknown as Record<string, unknown>)[c])).join(","));
    const filename = `${brand.slug.replace(/[^a-z0-9-]/gi, "-")}-${month || "all"}.csv`;
    return new Response([head, ...rows].join("\r\n"), {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${filename}"`, "cache-control": "no-store" },
    });
  });
}

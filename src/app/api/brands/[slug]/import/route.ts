import { NextResponse } from "next/server";
import { Brand, Video, logActivity } from "@/lib/models";
import { withDb, bad, who } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

/**
 * Seeds or refreshes a brand from a calendar.json produced by
 * projects/<slug>/content/build-calendar.mjs. Upserts by video code, so re-importing
 * a revised plan never destroys publish progress.
 */
export async function POST(req: Request, { params }: Ctx) {
  const { slug } = await params;
  const cal = await req.json().catch(() => null);
  if (!cal?.videos?.length) return bad("expected a calendar.json body with a videos array");

  return withDb(async () => {
    const prior = await Brand.findOne({ slug }).lean();
    const done: Record<string, boolean> = Object.fromEntries(
      ((prior?.setup as any[]) || []).map((s) => [s.id, !!s.done]),
    );
    const setup = (cal.setup || []).map((s: any) => ({ ...s, done: done[s.id] ?? !!s.done }));

    /* calendar.json lists platforms as strings; the account-existence flag is ours to
       track because it decides what the first month of work actually is. */
    const channels = (cal.platforms || []).map((p: string) => {
      const was = ((prior?.channels as any[]) || []).find((c) => c.platform === p);
      return was || { platform: p, handle: cal.handle || "", exists: p === "Facebook", note: was ? "" : "confirm" };
    });

    const brand = await Brand.findOneAndUpdate(
      { slug },
      {
        slug,
        name: cal.client || slug,
        kind: cal.kind || "client",
        constraint: cal.constraint,
        filmed_from: cal.filmed_from,
        cadence: cal.cadence,
        pillars: cal.pillars,
        formats: cal.formats,
        slots: cal.slots,
        series: cal.series,
        setup,
        months: cal.months,
        rules: cal.rules,
        research: cal.research,
        channels,
        contact: cal.contact,
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();

    let created = 0, updated = 0;
    for (const v of cal.videos) {
      const existing = await Video.findOne({ brand: brand!._id, code: v.id });
      const doc = {
        brand: brand!._id,
        code: v.id,
        month: v.month,
        date: v.date,
        day: v.day,
        time: v.time,
        title: v.title,
        hook: v.hook,
        pillar: v.pillar,
        format: v.format,
        series: v.series || "",
        reactive: !!v.reactive,
        duration: v.duration_s,
        goal: v.goal,
        script: v.script || [],
        assets: v.assets || [],
        assets_note: v.assets_note,
        spoken: v.spoken,
        caption: v.caption,
        cta: v.cta,
        platforms: v.platforms || [],
        composition: v.composition || "",
        notes: v.notes || "",
      };
      if (existing) { Object.assign(existing, doc); await existing.save(); updated++; }
      else { await Video.create({ ...doc, status: v.status || "planned", output: v.output || "", rendered_at: v.rendered_at || "" }); created++; }
    }

    await logActivity(brand!._id, who(req), "imported", `${created} new / ${updated} updated`, "calendar.json");
    return NextResponse.json({ brand: brand!.slug, created, updated, total: cal.videos.length });
  });
}

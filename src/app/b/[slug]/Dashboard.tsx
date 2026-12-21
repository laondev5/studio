"use client";
import Link from "next/link";
import { useMemo, useState, type CSSProperties } from "react";
import { api, cx, useApi } from "@/lib/client";
import { ThemeToggle } from "@/lib/theme";
import { SessionMenu, useSession } from "@/lib/session-client";
import { VideoDrawer } from "./VideoDrawer";

export type Video = {
  _id: string; code: string; month: string; date: string; day: string; time?: string;
  title: string; hook?: string; pillar?: string; format?: string; series?: string;
  reactive?: boolean; duration?: number; goal?: string; script?: any[]; assets?: string[];
  caption?: string; cta?: string; status: string; notes?: string; composition?: string;
  output?: string; platforms?: { name: string; cut?: string; caption?: string }[];
};
export type BoardRow = { _id: string; name: string; kind: string; video?: any; updatedAt: string; updatedBy?: string };
export type Payload = {
  brand: any; videos: Video[]; boards: BoardRow[];
};

const STS = ["planned", "briefed", "assets-ready", "building", "rendered", "approved", "posted", "blocked"];
const label = (s: string) => s === "assets-ready" ? "Assets ready" : s[0].toUpperCase() + s.slice(1);
const TODAY = new Date().toISOString().slice(0, 10);

export function Dashboard({ slug }: { slug: string }) {
  const { canEdit } = useSession();
  const { data, error, loading, reload } = useApi<Payload>(`/api/brands/${slug}`, 8000);
  const [tab, setTab] = useState("pipeline");
  const [month, setMonth] = useState<string>("");
  const [open, setOpen] = useState<string | null>(null);
  const [pillar, setPillar] = useState("");
  const [q, setQ] = useState("");

  const brand = data?.brand;
  const months = brand?.months || [];
  const activeMonth = month || months[0]?.id || "";

  const filtered = useMemo(() => {
    let v = data?.videos || [];
    if (pillar) v = v.filter((x) => x.pillar === pillar);
    if (q) { const s = q.toLowerCase(); v = v.filter((x) => (x.title + x.code + (x.hook || "")).toLowerCase().includes(s)); }
    return v;
  }, [data, pillar, q]);

  const stats = useMemo(() => {
    const v = data?.videos || [];
    return {
      total: v.length,
      posted: v.filter((x) => x.status === "posted").length,
      ready: v.filter((x) => ["rendered", "approved"].includes(x.status)).length,
      late: v.filter((x) => x.date && x.date < TODAY && x.status !== "posted").length,
      next: v.filter((x) => x.date >= TODAY && x.status !== "posted").sort((a, b) => a.date.localeCompare(b.date))[0],
    };
  }, [data]);

  if (loading && !data) return <main className="mx-auto max-w-6xl px-6 py-16">
    <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-[13.5px] text-ink2">Loading {slug}…</p><div className="flex flex-wrap items-center gap-2"><ThemeToggle /><SessionMenu /></div></div>
  </main>;
  if (error) return <main className="mx-auto max-w-6xl px-6 py-16">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><Link href="/" className="chip">← brands</Link><div className="flex flex-wrap items-center gap-2"><ThemeToggle /><SessionMenu /></div></div>
    <div className="card studio-alert-danger"><div className="bd">
    <p className="font-semibold text-danger">Cannot load this brand</p>
    <p className="mt-1 text-[13px] text-ink2">{error}</p>
    <button className="btn mt-3" onClick={reload}>Retry</button>
  </div></div></main>;
  if (!brand) return null;

  const pillars = brand.pillars || [];
  const formats = brand.formats || [];
  const thePillar = (id?: string) => pillars.find((p: any) => p.id === id) || { name: id, color: "var(--muted)" };
  const theFormat = (id?: string) => formats.find((f: any) => f.id === id) || { name: id };

  return (
    <main className="mx-auto max-w-[1420px] px-5 py-5">
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <Link href="/" className="chip hover:bg-surface-hover">← brands</Link>
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">{brand.name}</h1>
          <p className="text-[11.5px] uppercase tracking-wider text-ink2">
            {brand.cadence?.videos_per_month || 8} videos/month · {(brand.channels || []).filter((c: any) => c.exists).length}/{(brand.channels || []).length} channels live
          </p>
        </div>
        <nav className="ml-4 flex gap-1 rounded-[11px] bg-surface-muted p-1">
          {["pipeline", "calendar", "months", "formats", "boards", "research"].map((t) => (
            <button key={t} className={cx("tab", tab === t && "on")} onClick={() => setTab(t)}>{label(t)}</button>
          ))}
        </nav>
        <Link className="btn" href={`/b/${encodeURIComponent(slug)}/ads`}>Ads research</Link>
        <div className="ml-auto flex items-center gap-2 text-[12px] text-ink2">
          <SessionMenu />
          <ThemeToggle />
          <button className="btn" onClick={reload}>Refresh</button>
        </div>
      </header>

      {!canEdit && <p className="mb-4 rounded-xl border border-line bg-surface px-4 py-3 text-[13px] text-ink2">Client review is read-only. You can inspect plans and video details; editors and owners make changes.</p>}
      <p className="mb-4 text-[12px] text-ink2">Dates and statuses are planning records. Studio does not schedule or publish posts to social platforms.</p>

      {brand.constraint && tab !== "research" && (
        <div className="studio-alert-warning mb-4 flex items-center gap-3 rounded-xl border px-4 py-3 text-[13px]">
          <span>⚠︎</span><span>{brand.constraint}</span>
        </div>
      )}

      {tab === "pipeline" && <Pipeline {...{ brand, filtered, months, activeMonth, setMonth, stats, thePillar, theFormat, pillar, setPillar, q, setQ, setOpen, reload }} />}
      {tab === "calendar" && <CalendarGrid {...{ brand, filtered, months, activeMonth, setMonth, thePillar, theFormat, setOpen, reload }} />}
      {tab === "months" && <Months {...{ brand, data: data!, activeMonth, setMonth, setTab, setOpen }} />}
      {tab === "formats" && <Formats {...{ formats, data: data!, setPillar, setOpen }} />}
      {tab === "boards" && <Boards {...{ slug, data: data!, reload, setTab }} />}
      {tab === "research" && <Research brand={brand} />}

      {open && <VideoDrawer slug={slug} video={data!.videos.find((v) => v._id === open)!} brand={brand} onClose={() => setOpen(null)} onSaved={reload} />}
    </main>
  );
}

/* ------------------------------------------------------------------ stats */
function StatCards({ stats, months }: any) {
  const cells = [
    ["Videos planned", stats.total, `${months.length} months planned`],
    ["Marked posted", stats.posted, `${Math.round(stats.total ? stats.posted / stats.total * 100 : 0)}% of the plan`],
    ["Made & waiting", stats.ready, "rendered or approved, not posted"],
    ["Late", stats.late, stats.late ? "past date, not posted" : "nothing overdue"],
    ["Next planned", stats.next ? stats.next.date.slice(5) : "—", stats.next ? stats.next.title : "queue empty"],
  ];
  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {cells.map(([k, v, l]) => (
        <div key={k as string} className="card"><div className="bd">
          <div className="text-[11px] uppercase tracking-wider text-ink2">{k}</div>
          <div className="mt-1 text-[25px] font-semibold tracking-tight">{v}</div>
          <div className="text-[12.3px] text-ink2">{l}</div>
        </div></div>
      ))}
    </div>
  );
}

/* ----------------------------------------------------------------- views */
function Pipeline({ brand, filtered, months, activeMonth, setMonth, stats, thePillar, theFormat, pillar, setPillar, q, setQ, setOpen, reload }: any) {
  const scoped = filtered.filter((v: Video) => v.month === activeMonth);
  const by: Record<string, Video[]> = Object.fromEntries(STS.map((s) => [s, []]));
  scoped.forEach((v: Video) => (by[v.status] ||= []).push(v));
  return (<>
    <StatCards stats={stats} months={months} />
    <div className="card mb-4"><div className="bd">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select className="field !w-auto" value={activeMonth} onChange={(e) => setMonth(e.target.value)}>
          {months.map((m: any) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
        <select className="field !w-auto" value={pillar} onChange={(e) => setPillar(e.target.value)}>
          <option value="">All pillars</option>
          {(brand.pillars || []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <input className="field !w-[240px]" placeholder="Search titles, hooks, ids…" value={q} onChange={(e) => setQ(e.target.value)} />
        <a className="btn ml-auto" href={`/api/brands/${brand.slug}/export?month=${activeMonth}`}>Export month CSV</a>
      </div>
      <div className="grid gap-3 overflow-x-auto sm:grid-cols-4 xl:grid-cols-8">
        {STS.map((s) => (
          <div key={s} className="min-h-[170px] rounded-[14px] border border-line bg-surface-muted">
            <div className="flex items-center border-b border-line px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink2">
              {label(s)}<span className="ml-auto rounded bg-surface px-1.5 text-[11px]">{(by[s] || []).length}</span>
            </div>
            <div className="grid gap-2 p-2">
              {(by[s] || []).length === 0 && <div className="py-6 text-center text-[12px] text-muted">—</div>}
              {(by[s] || []).map((v: Video) => (
                <button key={v._id} onClick={() => setOpen(v._id)}
                  className="rounded-xl border border-line bg-surface p-3 text-left transition hover:-translate-y-px hover:shadow-md">
                  <div className="text-[13px] font-semibold leading-snug tracking-tight">{v.title}</div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    <span className="chip chip-pillar" style={{ "--pillar-color": thePillar(v.pillar).color } as CSSProperties}>{thePillar(v.pillar).name}</span>
                    <span className="chip chip-info">{theFormat(v.format).name}</span>
                  </div>
                  <div className="mt-2 flex justify-between text-[11.5px] text-ink2">
                    <span>{v.code}</span><span>{v.date?.slice(5)} · {v.duration}s</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div></div>
    <PillarMix brand={brand} scoped={scoped} setPillar={setPillar} />
    <Setup brand={brand} reload={reload} />
  </>);
}

function PillarMix({ brand, scoped, setPillar }: any) {
  const counts: Record<string, number> = {};
  scoped.forEach((v: Video) => { counts[v.pillar || "?"] = (counts[v.pillar || "?"] || 0) + 1 });
  return (
    <div className="card mb-4"><div className="hd"><h3 className="text-[14px] font-semibold">Pillar balance</h3>
      <span className="ml-auto text-[12px] text-ink2">{scoped.length} videos in view</span></div>
      <div className="bd grid gap-3">
        {(brand.pillars || []).map((p: any) => {
          const n = counts[p.id] || 0, pct = scoped.length ? Math.round(n / scoped.length * 100) : 0;
          return (
            <div key={p.id} className="cursor-pointer" onClick={() => setPillar(p.id)} title={p.why}>
              <div className="mb-1 flex justify-between text-[13px]">
                <b className="font-semibold">{p.name}</b>
                <span className="text-ink2">{n} · {pct}% <span className="text-muted">(target {p.share || "—"})</span></span>
              </div>
              <div className="h-[7px] overflow-hidden rounded bg-surface-hover"><div style={{ width: `${pct}%`, background: p.color }} className="h-full" /></div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Setup({ brand, reload }: any) {
  const { canEdit } = useSession();
  const { data: items, reload: r2 } = useApi<any[]>(`/api/brands/${brand.slug}/setup`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function update(id: string, done: boolean) {
    if (!canEdit || busy) return;
    setBusy(true); setError("");
    try { await api(`/api/brands/${brand.slug}/setup`, { method: "POST", body: JSON.stringify({ id, done }) }); await r2(); await reload(); }
    catch (e) { setError(e instanceof Error ? e.message : "Unable to update pre-flight."); }
    finally { setBusy(false); }
  }
  if (!items?.length) return null;
  const done = items.filter((i) => i.done).length;
  return (
    <div className="card"><div className="hd"><h3 className="text-[14px] font-semibold">Pre-flight</h3>
      <span className="ml-auto text-[12px] text-ink2">{done}/{items.length} done</span></div>
      <div className="bd grid gap-1.5">
        {items.map((s: any) => (
          <label key={s.id} className={cx("flex items-start gap-3 rounded-lg px-2 py-1.5 text-[13.5px]", canEdit && "cursor-pointer hover:bg-surface-muted")}
                 style={{ opacity: s.done ? 0.55 : 1 }}>
            <input type="checkbox" checked={s.done} className="mt-1 accent-orange-500" disabled={!canEdit || busy}
              onChange={(e) => { void update(s.id, e.target.checked); }} />
            <span>{s.label} <span className="text-[12px] text-ink2">· {s.due}</span></span>
          </label>
        ))}
        {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
      </div>
    </div>
  );
}

function CalendarGrid({ brand, filtered, months, activeMonth, setMonth, thePillar, theFormat, setOpen }: any) {
  const mo = months.find((m: any) => m.id === activeMonth) || months[0];
  if (!mo) return null;
  const [y, m] = mo.id.split("-").map(Number);
  const days = new Date(y, m, 0).getDate();
  const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const byDate: Record<string, Video[]> = {};
  filtered.filter((v: Video) => v.month === mo.id).forEach((v: Video) => { (byDate[v.date] ||= []).push(v) });
  const idx = months.findIndex((x: any) => x.id === mo.id);
  return (
    <div className="card"><div className="hd">
      <h3 className="text-[14px] font-semibold">{mo.label} — {mo.theme}</h3>
      <div className="ml-auto flex gap-1">
        <button className="btn" disabled={idx <= 0} onClick={() => setMonth(months[Math.max(0, idx - 1)].id)}>‹</button>
        <button className="btn" disabled={idx >= months.length - 1} onClick={() => setMonth(months[Math.min(months.length - 1, idx + 1)].id)}>›</button>
      </div>
    </div>
    <div className="bd">
      <p className="mb-3 rounded-xl bg-accent-soft px-4 py-2.5 text-[13px]">{mo.goal}</p>
      <div className="grid grid-cols-7 gap-2">
        {["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map((d) => <div key={d} className="px-1 text-[11px] font-semibold uppercase tracking-wider text-ink2">{d}</div>)}
        {Array.from({ length: firstDow }).map((_, i) => <div key={`x${i}`} />)}
        {Array.from({ length: days }).map((_, i) => {
          const d = i + 1, ds = `${mo.id}-${String(d).padStart(2, "0")}`;
          return (
            <div key={ds} className={cx("min-h-[104px] rounded-xl border p-2", ds === TODAY ? "border-accent-line bg-accent-soft" : "border-line bg-surface")}>
              <div className="text-[12px] font-semibold text-ink2">{d}</div>
              {(byDate[ds] || []).map((v) => (
                <button key={v._id} onClick={() => setOpen(v._id)}
                  className={cx("mt-1.5 line-clamp-2 w-full rounded-md px-2 py-1 text-left text-[11.5px] font-semibold",
                    v.status === "posted" ? "bg-success-soft text-success" : "bg-accent-soft text-accent-text")}
                  title={`${v.title} — ${theFormat(v.format).name}`}>{v.title}</button>
              ))}
            </div>
          );
        })}
      </div>
    </div></div>
  );
}

function Months({ brand, data, activeMonth, setMonth, setTab }: any) {
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {(brand.months || []).map((m: any) => {
        const vids: Video[] = data.videos.filter((v: Video) => v.month === m.id);
        const done = vids.filter((v: Video) => v.status === "posted").length;
        return (
          <button key={m.id} className="card text-left transition hover:-translate-y-px hover:shadow-lg"
            onClick={() => { setMonth(m.id); setTab("calendar") }}>
            <div className="bd">
              <div className="text-[11.5px] font-semibold uppercase tracking-wider text-accent-text">{m.label} · {done}/{vids.length}</div>
              <div className="mt-1 text-[15px] font-semibold tracking-tight">{m.theme}</div>
              <p className="mt-1 line-clamp-3 text-[12.5px] text-ink2">{m.goal}</p>
              <div className="mt-2 h-[6px] overflow-hidden rounded bg-surface-hover"><div className="h-full bg-success" style={{ width: `${vids.length ? done / vids.length * 100 : 0}%` }} /></div>
              <ol className="mt-3 grid gap-0.5 text-[12.3px]">
                {vids.map((v) => <li key={v._id} className="truncate">{v.title} <span className="text-ink2">· {v.date?.slice(5)}</span></li>)}
              </ol>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function Formats({ formats, data }: any) {
  return (
    <div className="card"><div className="hd"><h3 className="text-[14px] font-semibold">Format library</h3>
      <span className="ml-auto text-[12px] text-ink2">every one is buildable without a camera</span></div>
      <div className="overflow-x-auto">
        <table className="w-full text-[13.3px]">
          <thead><tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-ink2">
            {["Format","Length","Hook shape","Inputs","Effort","Best on","Used"].map((h) => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}
          </tr></thead>
          <tbody>
            {formats.map((f: any) => (
              <tr key={f.id} className="border-b border-line hover:bg-surface-muted">
                <td className="px-3 py-2.5"><b className="font-semibold">{f.name}</b>{f.note && <div className="text-[11.5px] text-ink2">{f.note}</div>}</td>
                <td className="whitespace-nowrap px-3 py-2.5">{f.min}{f.min && f.max ? "–" : ""}{f.max}s</td>
                <td className="px-3 py-2.5 text-ink2">{f.hook_shape}</td>
                <td className="px-3 py-2.5">{f.inputs}</td>
                <td className="px-3 py-2.5">{f.effort}</td>
                <td className="px-3 py-2.5">{(f.platforms || []).map((p: string) => <span key={p} className="chip mr-1">{p}</span>)}{f.loop && <span className="chip chip-accent">loops</span>}</td>
                <td className="px-3 py-2.5 font-semibold">{data.videos.filter((v: Video) => v.format === f.id).length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Boards({ slug, data, reload }: any) {
  const { canEdit } = useSession();
  const [name, setName] = useState("");
  const [forVideo, setForVideo] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function create(storyboard: boolean) {
    if (!canEdit || busy) return;
    setBusy(true); setErr("");
    try {
      const b = await api<any>(`/api/brands/${slug}/boards`, { method: "POST",
        body: JSON.stringify({ name: name || (storyboard && forVideo ? `${forVideo} storyboard` : "New board"), kind: storyboard ? "storyboard" : "planning", video: null }) });
      if (storyboard && forVideo) await api(`/api/boards/${b._id}/seed`, { method: "POST", body: JSON.stringify({ video: forVideo }) });
      if (!storyboard && !forVideo) await api(`/api/boards/${b._id}/seed`, { method: "POST", body: JSON.stringify({ planning: true }) });
      setName(""); reload();
      location.href = `/b/${slug}/board/${b._id}`;
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); setBusy(false); }
  }
  return (
    <div className={cx("grid gap-4", canEdit && "lg:grid-cols-[1fr_360px]")}>
      <div className="card"><div className="hd"><h3 className="text-[14px] font-semibold">Boards</h3>
        <span className="ml-auto text-[12px] text-ink2">{data.boards.length} total</span></div>
        <div className="bd grid gap-2">
          {data.boards.length === 0 && <p className="py-6 text-center text-[13px] text-ink2">{canEdit ? "No boards yet — create one on the right." : "No boards available for review yet."}</p>}
          {data.boards.map((b: BoardRow) => (
            <Link key={b._id} href={`/b/${slug}/board/${b._id}`} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 hover:shadow-md">
              <div>
                <div className="text-[13.8px] font-semibold">{b.name}</div>
                <div className="text-[12px] text-ink2">{b.kind} · edited {new Date(b.updatedAt).toLocaleString()} {b.updatedBy ? `by ${b.updatedBy}` : ""}</div>
              </div>
              <span className="chip ml-auto">{b.kind}</span>
            </Link>
          ))}
        </div>
      </div>
      {canEdit && <div className="card"><div className="hd"><h3 className="text-[14px] font-semibold">New board</h3></div>
        <fieldset disabled={busy} className="bd grid min-w-0 gap-3">
          <legend className="sr-only">Create a board</legend>
          <input className="field" aria-label="Board name" placeholder="Board name" value={name} onChange={(e) => setName(e.target.value)} />
          <select className="field" aria-label="Linked video" value={forVideo} onChange={(e) => setForVideo(e.target.value)}>
            <option value="">— not tied to a video (pillar board) —</option>
            {data.videos.slice(0, 40).map((v: Video) => <option key={v._id} value={v.code}>{v.code} · {v.title.slice(0, 44)}</option>)}
          </select>
          <p className="text-[12.3px] leading-relaxed text-ink2">
            Pick a video and the board is generated from its beat sheet — one frame per beat, arrows between them, CTA last.
            Leave it empty for a pillar planning board with every video as a sticky.
          </p>
          <button className="btn btn-a" onClick={() => create(!!forVideo)} disabled={busy}>{busy ? "Creating…" : "Create and open"}</button>
          {err && <p role="alert" className="text-[12.5px] text-danger">{err}</p>}
        </fieldset>
      </div>}
    </div>
  );
}

function Research({ brand }: any) {
  return (
    <div className="grid gap-4">
      {(brand.research || []).map((s: any) => (
        <div key={s.title} className="card"><div className="hd"><h3 className="text-[14px] font-semibold">{s.title}</h3>
          {s.source && <span className="ml-auto text-[12px] text-ink2">{s.source}</span>}</div>
          <div className="bd prose-studio text-[13.5px] leading-relaxed" dangerouslySetInnerHTML={{ __html: md(s.body || "") }} />
        </div>
      ))}
      {(brand.rules || []).length > 0 && (
        <div className="card"><div className="hd"><h3 className="text-[14px] font-semibold">Non-negotiables</h3></div>
          <ul className="bd grid gap-2 text-[13.5px]">
            {brand.rules.map((r: string) => <li key={r} className="flex gap-2"><span className="text-danger">✕</span><span>{r}</span></li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

const esc = (s: string) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
function md(src: string) {
  const out: string[] = []; let inList = false, inTbl = false;
  for (const L of src.split("\n")) {
    const inline = (t: string) => esc(t).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*([^*]+)\*/g, "$1<i>$2</i>");
    if (/^\s*\|/.test(L)) {
      const cells = L.split("|").slice(1, -1).map((s) => s.trim());
      if (/^[\s:\-|]+$/.test(L)) continue;
      if (!inTbl) { out.push("<table class='w-full text-[12.8px]'><thead><tr>" + cells.map((c) => `<th class='border-b px-2 py-1.5 text-left'>${inline(c)}</th>`).join("") + "</tr></thead><tbody>"); inTbl = true; }
      else out.push("<tr>" + cells.map((c) => `<td class='border-b px-2 py-1.5 align-top'>${inline(c)}</td>`).join("") + "</tr>");
      continue;
    }
    if (inTbl) { out.push("</tbody></table>"); inTbl = false }
    if (/^\s*[-*]\s/.test(L)) { if (!inList) { out.push("<ul class='grid gap-1 pl-4'>"); inList = true } out.push(`<li>${inline(L.replace(/^\s*[-*]\s/, ""))}</li>`); continue }
    if (inList) { out.push("</ul>"); inList = false }
    if (!L.trim()) continue;
    out.push(`<p class='my-2'>${inline(L)}</p>`);
  }
  if (inTbl) out.push("</tbody></table>");
  if (inList) out.push("</ul>");
  return out.join("");
}

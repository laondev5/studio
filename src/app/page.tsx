"use client";
import Link from "next/link";
import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { ThemeToggle } from "@/lib/theme";
import { SessionMenu, useSession } from "@/lib/session-client";

type Brand = {
  _id: string; slug: string; name: string; kind: string; status: string;
  constraint?: string; videoCount: number; postedCount: number;
  channels?: { platform: string; handle?: string; exists?: boolean }[];
};

export default function Home() {
  const { isOwner } = useSession();
  const { data: brands, error, loading, reload } = useApi<Brand[]>("/api/brands");
  const [form, setForm] = useState({ name: "", slug: "", kind: "prospect" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function create() {
    if (!isOwner || busy) return;
    setBusy(true); setErr(null);
    try { await api("/api/brands", { method: "POST", body: JSON.stringify(form) }); setForm({ name: "", slug: "", kind: "prospect" }); reload(); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid h-9 w-9 place-items-center rounded-[10px] font-extrabold text-white"
             style={{ background: "linear-gradient(150deg,#f47b20,#d9620c)" }}>S</div>
        <div>
          <h1 className="text-[19px] font-semibold tracking-tight">Studio</h1>
          <p className="text-[12.5px] text-ink2">One place to plan content for every brand — calendar, pipeline and storyboards.</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2"><ThemeToggle /><SessionMenu /></div>
      </div>

      {error && (
        <div className="card studio-alert-danger mt-8">
          <div className="bd">
            <p className="text-[14px] font-semibold text-danger">Cannot load your brands</p>
            <p role="alert" className="mt-1 text-[13px] leading-relaxed text-ink2">{error}</p>
            <button className="btn mt-3" onClick={reload}>Try again</button>
          </div>
        </div>
      )}

      {loading && !brands && <p className="mt-10 text-[13.5px] text-ink2">Loading brands…</p>}

      {brands && (
        <>
          <h2 className="mt-10 mb-3 text-[13px] font-semibold uppercase tracking-wider text-ink2">
            Brands <span className="font-normal normal-case">({brands.length})</span>
          </h2>
          {brands.length === 0 && (
            <div className="card"><div className="bd text-[13.5px] text-ink2">
              {isOwner ? "No brands yet. Add one below or import an existing plan." : "No brands are assigned to your account. Ask your Studio owner for access."}
            </div></div>
          )}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {brands.map((b) => (
              <Link key={b._id} href={`/b/${b.slug}`} className="card transition hover:-translate-y-px hover:shadow-lg">
                <div className="bd">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-semibold tracking-tight">{b.name}</span>
                    <span className="chip ml-auto">{b.kind}</span>
                  </div>
                  <div className="mt-2 text-[12.5px] text-ink2">
                    {b.videoCount} videos planned · {b.postedCount} marked posted
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {(b.channels || []).map((c) => (
                      <span key={c.platform} className={`chip ${c.exists ? "" : "opacity-50"}`}>
                        {c.platform}{c.handle ? ` ${c.handle}` : ""}{!c.exists ? " · to create" : ""}
                      </span>
                    ))}
                  </div>
                  {b.constraint && <p className="mt-3 line-clamp-2 text-[12px] text-ink2">{b.constraint}</p>}
                </div>
              </Link>
            ))}
          </div>
        </>
      )}

      {isOwner && <>
      <h2 className="mt-12 mb-3 text-[13px] font-semibold uppercase tracking-wider text-ink2">Add a brand</h2>
      <div className="card"><div className="bd grid gap-3 sm:grid-cols-[1fr_1fr_150px_auto] sm:items-end">
        <label className="block">
          <span className="mb-1 block text-[12px] text-ink2">Name</span>
          <input className="field" value={form.name} placeholder="Beauty in Line"
                 onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] text-ink2">Slug (optional)</span>
          <input className="field" value={form.slug} placeholder="beauty-in-line"
                 onChange={(e) => setForm({ ...form, slug: e.target.value })} />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] text-ink2">Kind</span>
          <select className="field" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
            <option value="prospect">prospect</option><option value="client">client</option><option value="internal">internal</option>
          </select>
        </label>
        <button className="btn btn-p" onClick={create} disabled={busy || !form.name.trim()}>{busy ? "…" : "Create"}</button>
      </div>
      {err && <p role="alert" className="px-[18px] pb-3 text-[12.5px] text-danger">{err}</p>}
      </div>
      </>}
      <p className="mt-8 text-[12px] text-ink2">
        Edits save straight to MongoDB on the VPS. Nothing in here posts anything — publishing is always a human in the platform app.
      </p>
    </main>
  );
}

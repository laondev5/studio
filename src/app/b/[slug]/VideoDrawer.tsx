"use client";
import Link from "next/link";
import { useEffect, useState, type CSSProperties } from "react";
import { api, cx } from "@/lib/client";
import { useSession } from "@/lib/session-client";

const STS = ["planned", "briefed", "assets-ready", "building", "rendered", "approved", "posted", "blocked"];
const label = (s: string) => (s === "assets-ready" ? "Assets ready" : s[0].toUpperCase() + s.slice(1));

export function VideoDrawer({ slug, video, brand, onClose, onSaved }: any) {
  const { canEdit } = useSession();
  const [v, setV] = useState<any>(video);
  const [boards, setBoards] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { setV(video); setMsg("") }, [video]);
  useEffect(() => { api<any>(`/api/brands/${slug}/boards`).then(setBoards).catch(() => {}) }, [slug, v?.board]);

  if (!v) return null;
  const pillar = (brand.pillars || []).find((p: any) => p.id === v.pillar) || {};
  const fmt = (brand.formats || []).find((f: any) => f.id === v.format) || {};
  const dirty = JSON.stringify(v) !== JSON.stringify(video);

  async function patch(fields: any, quiet = true) {
    if (!canEdit || saving) return;
    setSaving(true); setMsg("");
    const next = { ...v, ...fields };
    setV(next);
    try {
      const saved = await api<any>(`/api/videos/${v._id}`, { method: "PATCH", body: JSON.stringify(fields) });
      setV({ ...next, ...saved });
      if (!quiet) setMsg("saved");
      onSaved();
    } catch (e) { setMsg(e instanceof Error ? e.message : "save failed") }
    finally { setSaving(false) }
  }

  async function makeBoard() {
    if (!canEdit || busy) return;
    setBusy(true); setMsg("");
    try {
      const b = await api<any>(`/api/brands/${slug}/boards`, {
        method: "POST", body: JSON.stringify({ name: `${v.code} storyboard`, kind: "storyboard", video: v._id }),
      });
      await api(`/api/boards/${b._id}/seed`, { method: "POST", body: JSON.stringify({ video: v.code }) });
      location.href = `/b/${slug}/board/${b._id}`;
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); setBusy(false) }
  }

  const linked = boards.find((b) => (typeof b.video === "string" ? b.video === v._id : b.video?._id === v._id))
    || boards.find((b) => b.name.startsWith(v.code));

  return (<>
    <div className="fixed inset-0 z-40 bg-overlay backdrop-blur-[1px]" onClick={onClose} />
    <aside className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[640px] flex-col border-l border-line bg-canvas shadow-2xl">
      <header className="flex items-start gap-3 border-b border-line bg-surface-overlay px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="chip chip-pillar" style={{ "--pillar-color": pillar.color } as CSSProperties}>{pillar.name}</span>
            <span className="chip chip-info">{fmt.name}</span>
            {v.reactive && <span className="chip chip-warning">reactive slot</span>}
          </div>
          <h2 className="mt-1.5 truncate text-[17px] font-semibold tracking-tight">{v.title}</h2>
          <p className="text-[12px] text-ink2">{v.code} · {v.date} {v.time} · {v.duration}s · {v.month}</p>
        </div>
        <button className="btn ml-auto shrink-0" onClick={onClose}>Close ✕</button>
      </header>

      <div className="flex-1 overflow-y-auto px-5 py-4">
        {!canEdit && <p className="mb-4 rounded-xl border border-line bg-surface px-3 py-2 text-[13px] text-ink2">Client review is read-only. An editor or owner can update this video and create its storyboard.</p>}
        <p className="mb-4 text-[12px] text-ink2">Status tracks the team's progress. Marking a video posted does not publish it to any platform.</p>
        <fieldset disabled={!canEdit || saving} className="min-w-0" aria-busy={saving}>
        <legend className="sr-only">Video details</legend>
        <Field label="Status">
          <div className="flex flex-wrap gap-1.5">
            {STS.map((s) => (
              <button type="button" key={s} aria-pressed={v.status === s} onClick={() => patch({ status: s }, false)}
                className={cx("rounded-lg border px-2.5 py-1 text-[12.2px] font-semibold transition",
                  v.status === s ? `st-${s} border-transparent` : "border-line bg-surface text-ink2 hover:bg-surface-muted")}>
                {label(s)}
              </button>
            ))}
          </div>
        </Field>

        {v.hook && <Field label="Hook (first 2s)"><p className="text-[14px] italic leading-relaxed">“{v.hook}”</p></Field>}
        {v.goal && <Field label="Goal"><p className="text-[13.5px] leading-relaxed text-ink2">{v.goal}</p></Field>}

        <Field label="Title">
          <input className="field" aria-label="Title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })}
            onBlur={(e) => e.target.value !== video.title && patch({ title: e.target.value })} />
        </Field>

        {(v.script || []).length > 0 && (
          <Field label="Beat sheet">
            <table className="w-full overflow-hidden rounded-xl border border-line text-[12.8px]">
              <thead><tr className="bg-surface-muted text-left text-[11px] uppercase tracking-wider text-ink2">
                <th className="px-2.5 py-1.5 font-semibold">t</th><th className="px-2.5 py-1.5 font-semibold">On screen</th>
                <th className="px-2.5 py-1.5 font-semibold">Motion</th><th className="px-2.5 py-1.5 font-semibold">Audio</th></tr></thead>
              <tbody>
                {v.script.map((b: any, i: number) => (
                  <tr key={i} className="border-t border-line align-top">
                    <td className="whitespace-nowrap px-2.5 py-2 font-mono text-[11.5px] text-ink2">{b.t}</td>
                    <td className="px-2.5 py-2 font-medium">{b.screen}</td>
                    <td className="px-2.5 py-2 text-ink2">{b.motion}</td>
                    <td className="px-2.5 py-2 text-ink2">{b.audio}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Field>
        )}

        {(v.assets || []).length > 0 && (
          <Field label="Assets to gather">
            <ul className="grid gap-1 text-[13.2px]">
              {v.assets.map((a: string) => <li key={a} className="flex gap-2"><span className="text-accent-text">◆</span><span>{a}</span></li>)}
            </ul>
          </Field>
        )}

        {(v.platforms || []).length > 0 && (
          <Field label="Per platform">
            <div className="grid gap-2">
              {v.platforms.map((p: any) => (
                <div key={p.name} className="rounded-xl border border-line bg-surface px-3 py-2 text-[13px]">
                  <b className="font-semibold">{p.name}</b>
                  {p.cut && <span className="chip ml-2">{p.cut}</span>}
                  {p.caption && <div className="mt-1 text-ink2">{p.caption}</div>}
                  {!p.exists && brand.channels?.find((c: any) => c.platform === p.name)?.exists === false
                    && <div className="mt-1 text-[12px] text-danger">account not created yet</div>}
                </div>
              ))}
            </div>
          </Field>
        )}

        <Field label="Caption (paste-ready)">
          <textarea className="field min-h-[92px] font-mono text-[12.5px]" aria-label="Caption" value={v.caption || ""}
            onChange={(e) => setV({ ...v, caption: e.target.value })}
            onBlur={(e) => e.target.value !== (video.caption || "") && patch({ caption: e.target.value })} />
        </Field>

        <Field label="Notes">
          <textarea className="field min-h-[64px] text-[13px]" aria-label="Notes" placeholder="Casts, approvals, what the client said…"
            value={v.notes || ""} onChange={(e) => setV({ ...v, notes: e.target.value })}
            onBlur={(e) => e.target.value !== (video.notes || "") && patch({ notes: e.target.value })} />
        </Field>

        {v.output && <Field label="Last render"><code className="text-[12.3px] break-all">{v.output}</code></Field>}
        </fieldset>
      </div>

      <footer className="flex flex-wrap items-center gap-2 border-t border-line bg-surface-overlay px-5 py-3">
        {linked
          ? <Link href={`/b/${slug}/board/${linked._id}`} className="btn btn-a">Open storyboard</Link>
          : canEdit && <button className="btn btn-a" onClick={makeBoard} disabled={busy}>{busy ? "Building…" : "Storyboard this video"}</button>}
        {canEdit && v.composition && <code className="rounded-lg bg-surface-muted px-2 py-1.5 text-[11.8px] text-ink2">npm run render {v.composition}</code>}
        <span role="status" className="ml-auto text-[12px] text-ink2">{saving ? "saving…" : canEdit && dirty ? "unsaved" : v.status === "posted" ? "Marked posted" : ""} {msg && <span className={msg === "saved" ? "text-success" : "text-danger"}>{msg}</span>}</span>
      </footer>
    </aside>
  </>);
}

function Field({ label, children }: any) {
  return (
    <div className="mb-4">
      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink2">{label}</div>
      {children}
    </div>
  );
}

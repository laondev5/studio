"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api, cx, useApi } from "@/lib/client";
import { SessionMenu, useSession } from "@/lib/session-client";
import { ThemeToggle } from "@/lib/theme";
import { ADS_PLATFORMS, CAMPAIGN_STATUSES, campaignBody, campaignDraft, displayDate, label,
  type BrandSummary, type Campaign, type CampaignDraft } from "@/lib/campaign-client";

export function CampaignHeader({ slug, brand, title, detail = false }: { slug: string; brand?: BrandSummary; title?: string; detail?: boolean }) {
  return <header className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-3 sm:px-6">
    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2">
      <Link className="chip hover:bg-surface-hover" href="/">Brands</Link>
      <span className="text-muted" aria-hidden="true">/</span>
      <Link className="chip hover:bg-surface-hover" href={`/b/${encodeURIComponent(slug)}`}>{brand?.name || slug}</Link>
      {detail && <><span className="text-muted" aria-hidden="true">/</span><Link className="chip hover:bg-surface-hover" href={`/b/${encodeURIComponent(slug)}/ads`}>Ads & research</Link></>}
    </nav>
    <div className="min-w-0 flex-1">
      <h1 className="truncate text-[16px] font-semibold tracking-tight">{title || "Ads & campaign research"}</h1>
      <p className="text-[11px] text-ink2">Research, creative and experiments · no scheduling or publishing</p>
    </div>
    <div className="ml-auto flex flex-wrap items-center gap-2"><ThemeToggle /><SessionMenu /></div>
  </header>;
}

export function CampaignFields({ value, onChange, disabled = false }: { value: CampaignDraft; onChange: (next: CampaignDraft) => void; disabled?: boolean }) {
  const change = (key: keyof CampaignDraft, next: string) => onChange({ ...value, [key]: next });
  return <fieldset disabled={disabled} className="grid min-w-0 gap-3 text-[12px]">
    <label className="grid gap-1 font-medium">Campaign name<input className="field" required maxLength={200} value={value.name} onChange={(e) => change("name", e.target.value)} /></label>
    <label className="grid gap-1 font-medium">Research status<select className="field" value={value.status} onChange={(e) => change("status", e.target.value)}>{CAMPAIGN_STATUSES.map((status) => <option key={status} value={status}>{label(status)}</option>)}</select></label>
    {([['objective', 'Objective'], ['audience', 'Audience'], ['offer', 'Offer'], ['funnel', 'Funnel / customer journey']] as const).map(([key, title]) => <label key={key} className="grid gap-1 font-medium">{title}<textarea className="field min-h-[68px] resize-y" maxLength={20000} rows={2} value={value[key]} onChange={(e) => change(key, e.target.value)} /></label>)}
    <fieldset className="min-w-0"><legend className="mb-2 font-medium">Platforms to research</legend><div className="flex flex-wrap gap-2">{ADS_PLATFORMS.map((platform) => <label key={platform} className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1.5"><input type="checkbox" checked={value.platforms.includes(platform)} onChange={(e) => onChange({ ...value, platforms: e.target.checked ? [...value.platforms, platform] : value.platforms.filter((item) => item !== platform) })} />{platform}</label>)}</div></fieldset>
    <div className="grid grid-cols-2 gap-3">
      <label className="grid gap-1 font-medium">Planned budget<input className="field" type="number" min="0" max="1000000000000" step="any" placeholder="Not set" value={value.budget} onChange={(e) => change("budget", e.target.value)} /></label>
      <label className="grid gap-1 font-medium">Currency (ISO 3)<input className="field" maxLength={3} pattern="[A-Za-z]{3}" placeholder="e.g. NGN" value={value.currency} onChange={(e) => change("currency", e.target.value.toUpperCase())} /></label>
      <label className="grid gap-1 font-medium">Planned start<input className="field min-w-0" type="date" value={value.start} onChange={(e) => change("start", e.target.value)} /></label>
      <label className="grid gap-1 font-medium">Planned end<input className="field min-w-0" type="date" min={value.start || undefined} value={value.end} onChange={(e) => change("end", e.target.value)} /></label>
    </div>
    <label className="grid gap-1 font-medium">KPI<input className="field" maxLength={20000} placeholder="What would success mean?" value={value.kpi} onChange={(e) => change("kpi", e.target.value)} /></label>
    <label className="grid gap-1 font-medium">Notes<textarea className="field min-h-[90px] resize-y" rows={3} maxLength={20000} value={value.notes} onChange={(e) => change("notes", e.target.value)} /></label>
    <p className="text-[11px] font-normal leading-relaxed text-ink2">Budget and dates are planning notes only. Nothing here launches an ad or spends money.</p>
  </fieldset>;
}

export function AdsWorkspace({ slug }: { slug: string }) {
  const { canEdit } = useSession();
  const base = `/api/brands/${encodeURIComponent(slug)}`;
  const brandRequest = useApi<{ brand: BrandSummary }>(base);
  const campaigns = useApi<Campaign[]>(`${base}/campaigns`, 15000);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<CampaignDraft>(campaignDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = creating && JSON.stringify(draft) !== JSON.stringify(campaignDraft());
  useEffect(() => {
    if (!dirty && !busy) return;
    const leave = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [dirty, busy]);
  const rows = useMemo(() => (campaigns.data || []).filter((item) => (!status || item.status === status) &&
    `${item.name} ${item.objective || ""} ${item.audience || ""} ${(item.platforms || []).join(" ")}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [campaigns.data, query, status]);

  function close() {
    if (busy || (dirty && !confirm("Discard this unsaved campaign draft?"))) return;
    setCreating(false); setDraft(campaignDraft()); setError("");
  }
  async function create(event: FormEvent) {
    event.preventDefault();
    if (!canEdit || busy) return;
    setBusy(true); setError("");
    try {
      await api<Campaign>(`${base}/campaigns`, { method: "POST", body: JSON.stringify(campaignBody(draft)) });
      setCreating(false); setDraft(campaignDraft()); await campaigns.reload();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Campaign could not be created. Your draft is retained."); }
    finally { setBusy(false); }
  }
  const requestError = brandRequest.error || campaigns.error;
  const initialLoading = (brandRequest.loading || campaigns.loading) && (!brandRequest.data || !campaigns.data);
  return <div className="min-h-screen" onClickCapture={(event) => {
    if (!dirty && !busy) return;
    const anchor = (event.target as HTMLElement).closest("a");
    if (anchor && !confirm("Leave with an unsaved campaign draft?")) event.preventDefault();
  }}>
    <CampaignHeader slug={slug} brand={brandRequest.data?.brand} />
    <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
      {!canEdit && <p className="mb-4 rounded-xl border border-line bg-info-soft px-4 py-3 text-[13px] text-info">Client review: open any campaign to inspect its research, canvas and review timeline. Campaign edits are reserved for editors and owners.</p>}
      {requestError && <div role="alert" className="card studio-alert-danger mb-4"><div className="bd"><h2 className="font-semibold">Campaign workspace unavailable</h2><p className="mt-1 text-[13px] text-ink2">{requestError}</p><button type="button" className="btn mt-3" onClick={() => { void brandRequest.reload(); void campaigns.reload(); }}>Retry</button></div></div>}
      {initialLoading ? <p role="status" className="py-16 text-center text-ink2">Loading campaigns…</p> : brandRequest.data && campaigns.data && <>
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div><p className="mb-2 text-[11px] font-semibold uppercase tracking-[.16em] text-accent-text">Evidence before execution</p><h2 className="text-[28px] font-semibold tracking-tight">Campaign workspace</h2><p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-ink2">Collect sources, shape creative directions and design measurable tests on a freeform board. Reviews stay tied to the exact research revision.</p></div>
          {canEdit && <button type="button" className="btn btn-p" onClick={() => setCreating(true)}>+ New campaign</button>}
        </div>
        <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">{[
          ["Campaigns", campaigns.data.length, "All research workspaces"],
          ["Researching", campaigns.data.filter((item) => item.status === "researching").length, "Evidence being gathered"],
          ["Ready for review / testing", campaigns.data.filter((item) => item.status === "ready").length, "A planning status, not a launch"],
        ].map(([title, count, help]) => <div key={String(title)} className="card"><div className="bd"><p className="text-[11px] font-medium uppercase tracking-wide text-ink2">{title}</p><p className="mt-1 text-[28px] font-semibold">{count}</p><p className="text-[12px] text-ink2">{help}</p></div></div>)}</div>
        <div className="flex flex-col items-start gap-5 lg:flex-row">
          <section className="min-w-0 flex-1">
            <div className="mb-4 flex flex-wrap items-center gap-2"><input aria-label="Search campaigns" className="field min-w-0 sm:!w-[300px]" placeholder="Search campaigns, audiences, platforms…" value={query} onChange={(e) => setQuery(e.target.value)} /><select aria-label="Filter campaign status" className="field sm:!w-[180px]" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{CAMPAIGN_STATUSES.map((item) => <option key={item} value={item}>{label(item)}</option>)}</select><button type="button" className="btn ml-auto" onClick={() => void campaigns.reload()}>Refresh</button></div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {rows.map((item) => <Link key={item._id} href={`/b/${encodeURIComponent(slug)}/ads/${item._id}`} className="card group block min-w-0 transition hover:border-line-hover focus-visible:outline-2 focus-visible:outline-accent-text"><div className="bd flex h-full flex-col">
                <div className="mb-3 flex items-center justify-between gap-2"><span className={cx("chip", item.status === "ready" && "chip-info", item.status === "researching" && "chip-accent")}>{label(item.status)}</span><span className="text-ink2" aria-hidden="true">↗</span></div>
                <h3 className="break-words text-[16px] font-semibold tracking-tight group-hover:text-accent-text">{item.name}</h3>
                <p className="mt-2 line-clamp-3 text-[13px] leading-relaxed text-ink2">{item.objective || "No objective recorded yet."}</p>
                <div className="mt-4 flex flex-wrap gap-1">{(item.platforms || []).map((platform) => <span key={platform} className="chip">{platform}</span>)}</div>
                <p className="mt-4 border-t border-line pt-3 text-[11px] text-ink2">Updated {displayDate(item.updatedAt)}</p>
              </div></Link>)}
            </div>
            {!rows.length && <div className="card"><div className="bd py-12 text-center"><h3 className="text-[16px] font-semibold">{campaigns.data.length ? "No matching campaigns" : "Your first campaign starts with a question"}</h3><p className="mx-auto mt-2 max-w-md text-[13px] leading-relaxed text-ink2">{campaigns.data.length ? "Try another search or status filter." : "Create a research workspace, collect real evidence, then explore creative and experiment ideas. No sample client data is added."}</p>{canEdit && !campaigns.data.length && <button className="btn btn-p mt-4" onClick={() => setCreating(true)}>Create campaign</button>}</div></div>}
          </section>
          {creating && canEdit && <aside className="card w-full shrink-0 lg:w-[360px]"><form onSubmit={create}><div className="hd justify-between"><h2 className="font-semibold">New campaign</h2><button type="button" className="btn !px-2 !py-1" disabled={busy} onClick={close}>Cancel</button></div><div className="bd"><CampaignFields value={draft} onChange={setDraft} disabled={busy} />{error && <p role="alert" className="mt-3 text-[13px] text-danger">{error}</p>}<button className="btn btn-p mt-4 w-full" disabled={busy}>{busy ? "Creating…" : "Create research workspace"}</button></div></form></aside>}
        </div>
      </>}
    </main>
  </div>;
}

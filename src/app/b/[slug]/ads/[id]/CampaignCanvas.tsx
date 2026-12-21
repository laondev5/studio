"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import "@excalidraw/excalidraw/index.css";
import { api, ApiError, cx } from "@/lib/client";
import { useSession } from "@/lib/session-client";
import { useTheme } from "@/lib/theme";
import { text, type El } from "@/lib/board-elements";
import {
  CARD_KINDS, campaignBody, campaignDraft, campaignElements, cardBody, cardDraft, displayDate,
  downloadJSON, label, persistedState, placedCardId, preserveFiles, refreshCardElements,
  reviewIsStale, safeSource, sceneSignature, screenToScene,
  type BoardPayload, type Campaign, type CampaignCard, type CampaignDraft, type CampaignPayload,
  type CampaignReview, type CardDraft, type CardKind, type MediaRow, type Scene,
} from "@/lib/campaign-client";
import { CampaignFields, CampaignHeader } from "../AdsWorkspace";

const Excalidraw = dynamic(
  () => import("@excalidraw/excalidraw").then((m) => m.Excalidraw),
  { ssr: false, loading: () => <div className="grid h-full place-items-center text-[13px] text-ink2">Loading canvas…</div> },
);
const DRAG_TYPE = "application/x-studio-campaign-card";
type Panel = "inspector" | "settings" | "reviews";
type SaveState = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";
type FormState = (key: string, dirty: boolean, busy: boolean) => void;
const message = (error: unknown) => error instanceof Error ? error.message : "Request failed. Your local changes are retained.";
const later = (a: string, b: string) => Date.parse(a) > Date.parse(b) ? a : b;

export function CampaignCanvas({ slug, id }: { slug: string; id: string }) {
  const { canEdit } = useSession();
  const { theme } = useTheme();
  const [data, setData] = useState<CampaignPayload | null>(null);
  const [board, setBoard] = useState<BoardPayload["board"] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [boardAt, setBoardAt] = useState("");
  const [remote, setRemote] = useState(false);
  const [canvasKey, setCanvasKey] = useState(0);
  const [canvasReady, setCanvasReady] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [placed, setPlaced] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [newKind, setNewKind] = useState<CardKind | null>(null);
  const [panel, setPanel] = useState<Panel>("inspector");
  const [rail, setRail] = useState(true);
  const [details, setDetails] = useState(true);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [formCount, setFormCount] = useState(0);
  const [structuredDirty, setStructuredDirty] = useState(false);
  const [media, setMedia] = useState<MediaRow[]>([]);
  const [mediaError, setMediaError] = useState("");

  const ex = useRef<any>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const payload = useRef<CampaignPayload | null>(null);
  const editable = useRef(canEdit);
  editable.current = canEdit;
  const mounted = useRef(true);
  const fetchVersion = useRef(0);
  const mediaVersion = useRef(0);
  const revision = useRef("");
  const scene = useRef<Scene>({ elements: [], appState: {}, files: {} });
  const originalFiles = useRef<Scene["files"]>({});
  const firstChange = useRef(true);
  const signature = useRef("");
  const selectedOnCanvas = useRef("");
  const selectedRef = useRef<string | null>(null);
  const panelRef = useRef<Panel>("inspector");
  const dirty = useRef(false);
  const generation = useRef(0);
  const conflict = useRef(false);
  const replacing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flight = useRef<Promise<boolean> | null>(null);
  const forms = useRef(new Map<string, { dirty: boolean; busy: boolean }>());
  const flushRef = useRef<() => Promise<boolean>>(async () => false);
  const chooseRef = useRef<(value: string) => void>(() => {});

  const formState = useCallback<FormState>((key, isDirty, busy) => {
    if (isDirty || busy) forms.current.set(key, { dirty: isDirty, busy }); else forms.current.delete(key);
    if (!mounted.current) return;
    setFormCount(forms.current.size);
    setStructuredDirty([...forms.current].some(([name]) => name !== "review"));
  }, []);
  const cancelSave = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const schedule = useCallback(() => {
    cancelSave();
    if (!editable.current || conflict.current || replacing.current || flight.current || !mounted.current) return;
    timer.current = setTimeout(() => { timer.current = null; void flushRef.current(); }, 900);
  }, [cancelSave]);
  const flagRemote = useCallback(() => {
    conflict.current = true; cancelSave(); setRemote(true); setSaveState("conflict");
  }, [cancelSave]);

  function validScope(next: CampaignPayload) {
    if (next.brand?.slug !== slug || String(next.campaign.brand) !== String(next.brand._id) || String(next.campaign.board) !== String(next.board._id)) {
      throw new Error("This campaign does not belong to the brand in this URL.");
    }
  }
  const loadMedia = useCallback(async () => {
    const request = ++mediaVersion.current;
    try {
      const next = await api<MediaRow[]>(`/api/brands/${encodeURIComponent(slug)}/media`);
      if (mounted.current && request === mediaVersion.current) { setMedia(next); setMediaError(""); }
    } catch (reason) { if (mounted.current && request === mediaVersion.current) setMediaError(message(reason)); }
  }, [slug]);

  const refresh = useCallback(async () => {
    if (replacing.current) return;
    const request = ++fetchVersion.current;
    try {
      const next = await api<CampaignPayload>(`/api/campaigns/${id}`);
      if (!mounted.current || request !== fetchVersion.current) return;
      if (next.brand?.slug !== slug || String(next.campaign.brand) !== String(next.brand._id) || String(next.campaign.board) !== String(next.board._id)) throw new Error("Campaign brand does not match this URL.");
      // Never replace a local scene or form on a poll. Forms independently retain their base revision.
      payload.current = next; setData(next); setError("");
      if (revision.current && Date.parse(next.board.updatedAt) > Date.parse(revision.current) && !flight.current) flagRemote();
    } catch (reason) { if (mounted.current && request === fetchVersion.current) setError(message(reason)); }
  }, [id, slug, flagRemote]);

  async function loadScene(initial = false) {
    if (!initial && (flight.current || replacing.current || [...forms.current.values()].some((value) => value.busy))) { setNotice("Wait for the current canvas or form request to finish."); return; }
    if (!initial && dirty.current && !confirm("Replace your local canvas with the server revision? Download the local scene first to preserve it. Structured form drafts will remain open.")) return;
    replacing.current = true; cancelSave(); setReloading(true);
    const request = ++fetchVersion.current;
    try {
      const next = await api<CampaignPayload>(`/api/campaigns/${id}`);
      validScope(next);
      const result = await api<BoardPayload>(`/api/boards/${next.board._id}`);
      if (result.brand._id !== next.brand._id || result.board._id !== next.campaign.board) throw new Error("Campaign board scope does not match.");
      if (!mounted.current || request !== fetchVersion.current) return;
      const nextScene: Scene = { elements: result.board.elements || [], appState: persistedState(result.board.appState || {}), files: result.board.files || {} };
      const nextData = { ...next, board: { _id: result.board._id, updatedAt: result.board.updatedAt } };
      payload.current = nextData; setData(nextData); setBoard(result.board);
      revision.current = result.board.updatedAt; scene.current = nextScene; originalFiles.current = nextScene.files;
      dirty.current = false; conflict.current = false; firstChange.current = true; signature.current = "";
      selectedOnCanvas.current = ""; ex.current = null;
      setBoardAt(revision.current); setRemote(false); setSaveState("idle"); setCanvasReady(false);
      setPlaced(nextScene.elements.map(placedCardId).filter((value): value is string => !!value));
      setCanvasKey((value) => value + 1); setError(""); setNotice("");
      void loadMedia();
    } catch (reason) { if (mounted.current && request === fetchVersion.current) { setError(message(reason)); setNotice(initial ? "" : "Reload failed. Your local scene and drafts are retained."); } }
    finally { if (mounted.current && request === fetchVersion.current) { replacing.current = false; setLoading(false); setReloading(false); } }
  }

  useEffect(() => {
    mounted.current = true;
    void loadScene(true);
    const poll = setInterval(() => { if (!replacing.current) void refresh(); }, 12000);
    return () => { mounted.current = false; ++fetchVersion.current; ++mediaVersion.current; clearInterval(poll); cancelSave(); };
    // The route page keys this editor by slug/id; revisions and pending saves never cross campaigns.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, slug]);

  function readScene(): Scene {
    const canvas = ex.current;
    if (!canvas || firstChange.current) return scene.current;
    return { elements: canvas.getSceneElementsIncludingDeleted(), appState: persistedState(canvas.getAppState()),
      files: preserveFiles(originalFiles.current, canvas.getFiles()) };
  }
  function trackScene(next: Scene) {
    scene.current = next;
    const nextSignature = sceneSignature(next);
    if (signature.current === nextSignature) return;
    signature.current = nextSignature;
    dirty.current = true; generation.current += 1;
    if (!conflict.current && !flight.current) setSaveState("dirty");
    schedule();
  }
  function updateElements(elements: readonly El[]) {
    if (!editable.current || replacing.current || !ex.current || firstChange.current) return;
    trackScene({ ...readScene(), elements });
    setPlaced(elements.map(placedCardId).filter((value): value is string => !!value));
    ex.current.updateScene({ elements });
  }

  const flush = useCallback(async (): Promise<boolean> => {
    if (flight.current) return flight.current;
    if (!dirty.current) return true;
    if (!editable.current || conflict.current || replacing.current || !revision.current || !payload.current || !mounted.current || firstChange.current) return false;
    const snapshot = JSON.stringify(readScene());
    const body = JSON.stringify({ ...JSON.parse(snapshot), expectedAt: revision.current });
    const version = generation.current;
    cancelSave(); setSaveState("saving");
    const task = (async () => {
      let saved = false;
      try {
        const result = await api<{ ok: boolean; at: string }>(`/api/boards/${payload.current!.board._id}`, { method: "PUT", body });
        if (!result.ok || !result.at || !Number.isFinite(Date.parse(result.at))) throw new Error("Save did not acknowledge a valid revision. Reload before saving again.");
        if (!mounted.current) return false;
        revision.current = result.at; setBoardAt(result.at);
        originalFiles.current = JSON.parse(snapshot).files;
        dirty.current = generation.current !== version;
        // Only an acknowledged scene write advances the revision. Newer remote observations still pause saves.
        if (payload.current && Date.parse(payload.current.board.updatedAt) > Date.parse(result.at)) flagRemote();
        else {
          conflict.current = false; setRemote(false);
          if (payload.current) { payload.current = { ...payload.current, board: { ...payload.current.board, updatedAt: result.at } }; setData(payload.current); }
        }
        setSaveState(conflict.current ? "conflict" : dirty.current ? "dirty" : "saved");
        void refresh();
        saved = true; return !conflict.current;
      } catch (reason) {
        if (!mounted.current) return false;
        if (reason instanceof ApiError && reason.status === 409) {
          flagRemote(); setNotice("Canvas conflict: autosave is paused. Your local scene is retained. Download it before loading the server revision."); void refresh();
        } else { setSaveState("error"); setNotice(`Canvas save failed: ${message(reason)} Local scene retained.`); }
        return false;
      } finally {
        flight.current = null;
        // A change arriving during this request is saved separately against the acknowledged revision.
        if (saved && dirty.current && !conflict.current) schedule();
      }
    })();
    flight.current = task; return task;
    // readScene reads only live refs, not a render snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cancelSave, flagRemote, refresh, schedule]);
  flushRef.current = flush;

  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (dirty.current || flight.current || forms.current.size) { event.preventDefault(); event.returnValue = ""; }
    };
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); void flushRef.current(); }
    };
    window.addEventListener("beforeunload", leave); window.addEventListener("keydown", key);
    return () => { window.removeEventListener("beforeunload", leave); window.removeEventListener("keydown", key); };
  }, []);
  useEffect(() => { if (!canEdit) cancelSave(); }, [canEdit, cancelSave]);

  function canSwitch() {
    if ([...forms.current.values()].some((value) => value.busy)) { setNotice("Wait for the current form request to finish."); return false; }
    return !forms.current.size || confirm("Discard unsaved changes in the open form? Canvas edits will be retained.");
  }
  function openPanel(next: Panel) {
    if (next === panelRef.current) { setDetails(true); return; }
    if (!canSwitch()) return;
    panelRef.current = next; setPanel(next); setDetails(true);
  }
  function chooseCard(value: string) {
    if (panelRef.current === "inspector" && selectedRef.current === value && !newKind) { setDetails(true); return; }
    if (!canSwitch()) return;
    selectedRef.current = value; setSelected(value); setNewKind(null);
    panelRef.current = "inspector"; setPanel("inspector"); setDetails(true);
  }
  chooseRef.current = chooseCard;
  function createCard(value: CardKind) {
    if (!canEdit || replacing.current || !canSwitch()) return;
    selectedRef.current = null; setSelected(null); setNewKind(value);
    panelRef.current = "inspector"; setPanel("inspector"); setDetails(true);
  }
  function place(record: CampaignCard, clientX?: number, clientY?: number) {
    const canvas = ex.current, box = wrap.current?.getBoundingClientRect();
    if (!editable.current || replacing.current || !canvas || !box || firstChange.current) return;
    const elements = canvas.getSceneElementsIncludingDeleted() as El[];
    const existing = elements.find((element) => placedCardId(element) === record._id);
    if (existing) { canvas.scrollToContent([existing], { animate: true }); chooseCard(record._id); return; }
    const state = canvas.getAppState();
    const point = screenToScene(clientX ?? box.left + box.width / 2, clientY ?? box.top + box.height / 2, state);
    updateElements([...elements, ...campaignElements(record, point.x - 150, point.y - 90)]);
    canvas.setActiveTool({ type: "selection" }); chooseCard(record._id);
  }
  function addText() {
    const canvas = ex.current, box = wrap.current?.getBoundingClientRect();
    if (!editable.current || !canvas || !box || firstChange.current) return;
    const point = screenToScene(box.left + box.width / 2, box.top + box.height / 2, canvas.getAppState());
    updateElements([...canvas.getSceneElementsIncludingDeleted(), text(point.x, point.y, "Write a note", { fontSize: 20, strokeColor: theme === "dark" ? "#f2f2f4" : "#1d1d1f" })]);
    canvas.setActiveTool({ type: "text" });
  }
  function refreshLabels() {
    if (!editable.current || conflict.current || replacing.current || firstChange.current) return;
    let elements = readScene().elements;
    const records = payload.current?.cards || [];
    const placedIds = new Set(elements.map(placedCardId).filter(Boolean));
    for (const record of records) if (placedIds.has(record._id)) elements = refreshCardElements(elements, record);
    updateElements(elements);
    setNotice("Placed card labels now reflect the fetched records. Card positions, arrows and freeform edits were retained.");
  }
  function downloadScene() {
    downloadJSON({ type: "excalidraw", version: 2, source: window.location.origin, ...readScene(), baseRevision: revision.current }, `${slug.replace(/[^a-z0-9_-]/gi, "-")}-${id}-local.excalidraw`);
    setNotice("Local canvas download requested. Conflicts remain paused until you explicitly load the server scene.");
  }
  const onCampaignSaved = useCallback((saved: Campaign) => {
    ++fetchVersion.current;
    if (payload.current) { payload.current = { ...payload.current, campaign: saved }; setData(payload.current); }
    void refresh();
  }, [refresh]);
  function onCardSaved(saved: CampaignCard) {
    ++fetchVersion.current;
    if (payload.current) {
      const cards = payload.current.cards.some((item) => item._id === saved._id) ? payload.current.cards.map((item) => item._id === saved._id ? saved : item) : [...payload.current.cards, saved];
      payload.current = { ...payload.current, cards, cardsAt: later(payload.current.cardsAt, saved.updatedAt) }; setData(payload.current);
    }
    // This is a surgical update against the LIVE scene, never against a stale server snapshot.
    const current = readScene();
    if (current.elements.some((element) => placedCardId(element) === saved._id)) updateElements(refreshCardElements(current.elements, saved));
    selectedRef.current = saved._id; setSelected(saved._id); setNewKind(null);
    void refresh();
  }
  const shownCards = useMemo(() => (data?.cards || []).filter((item) => (!kind || item.kind === kind) &&
    `${item.title} ${item.body || ""} ${item.hook || ""} ${item.hypothesis || ""}`.toLowerCase().includes(query.toLowerCase().trim())), [data?.cards, query, kind]);
  const selectedCard = data?.cards.find((item) => item._id === selected);
  const currentBoardAt = data ? later(data.board.updatedAt, boardAt || data.board.updatedAt) : "";
  const sceneUnsaved = ["dirty", "saving", "error", "conflict"].includes(saveState);

  return <div className="flex h-[100dvh] min-h-[600px] flex-col" onClickCapture={(event) => {
    const anchor = (event.target as HTMLElement).closest("a");
    if (anchor && anchor.target !== "_blank" && (dirty.current || flight.current || forms.current.size) && !confirm("Leave with unsaved changes? Save or download your local scene and forms first.")) event.preventDefault();
  }}>
    <CampaignHeader slug={slug} brand={data?.brand} title={data?.campaign.name || "Campaign research"} detail />
    {loading && !board ? <main role="status" className="grid flex-1 place-items-center text-[13px] text-ink2">Loading campaign and canvas…</main> : !data || !board ? <main className="mx-auto w-full max-w-xl p-6"><div className="card studio-alert-danger"><div className="bd"><h2 className="font-semibold">Campaign unavailable</h2><p role="alert" className="mt-2 text-[13px] text-ink2">{error || "Campaign could not be found."}</p><button className="btn mt-3" disabled={reloading} onClick={() => void loadScene(true)}>Retry</button></div></div></main> : <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface-overlay px-4 py-2 text-[12px]">
        <span className="chip chip-accent">{label(data.campaign.status)}</span>
        <span role="status" className={cx("mr-auto", saveState === "error" || remote ? "text-danger" : "text-ink2")}>{!canEdit ? "View-only canvas · reviews available" : saveState === "saving" ? "Saving canvas…" : saveState === "saved" ? `Canvas saved ${displayDate(boardAt)}` : saveState === "dirty" ? "Canvas has unsaved changes" : saveState === "error" ? "Save failed · local canvas retained" : remote ? "Revision conflict · local canvas retained" : "Canvas up to date"}</span>
        <button className="btn !py-1.5" aria-expanded={rail} onClick={() => setRail((value) => !value)}>Cards</button>
        <button className="btn !py-1.5" onClick={() => ex.current?.scrollToContent(undefined, { fitToContent: true, animate: false })}>Fit canvas</button>
        {canEdit && <><button className="btn !py-1.5" disabled={!canvasReady || reloading} onClick={addText}>+ Freeform text</button><button className="btn !py-1.5" disabled={!canvasReady || remote || reloading} onClick={refreshLabels}>Refresh card labels</button><button className="btn !py-1.5" disabled={!canvasReady || remote || reloading || saveState === "saving"} onClick={() => void flush()}>Save canvas · Ctrl+S</button></>}
        <button className="btn !py-1.5" disabled={!canvasReady} onClick={downloadScene}>Download scene</button>
        <button className="btn !py-1.5" onClick={() => void refresh()}>Refresh records</button>
      </div>
      {remote && <div role="alert" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-warning-soft px-4 py-2 text-[12px] text-warning"><span className="mr-auto">The server canvas has changed. No local edits were overwritten. Autosave and revision-bound reviews are paused.</span><button className="btn !py-1" disabled={reloading || saveState === "saving"} onClick={() => void loadScene()}>Load server scene</button><button className="btn !py-1" onClick={downloadScene}>Download local first</button></div>}
      {error && <div role="alert" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-danger-soft px-4 py-2 text-[12px] text-danger"><span className="mr-auto">Refresh failed: {error} Local work is retained.</span><button className="btn !py-1" onClick={() => void refresh()}>Retry records</button></div>}
      {notice && <p role="status" className="shrink-0 border-b border-line px-4 py-2 text-[12px] text-ink2">{notice}</p>}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        {rail && <aside aria-label="Campaign cards" className="max-h-[38vh] w-full shrink-0 overflow-y-auto border-b border-line bg-surface p-3 lg:max-h-none lg:w-[265px] lg:border-r lg:border-b-0">
          <h2 className="text-[13px] font-semibold">Research library <span className="text-ink2">({data.cards.length})</span></h2>
          <p className="mt-1 text-[11px] leading-relaxed text-ink2">{canEdit ? "Drag a card onto the canvas or use Add to board. Click a placed card to inspect its record." : "Select a card to inspect evidence and creative. The canvas supports pan and zoom."}</p>
          {canEdit && <div className="mt-3 flex flex-wrap gap-1">{CARD_KINDS.map((item) => <button key={item} className="btn !px-2 !py-1.5 !text-[11px]" onClick={() => createCard(item)}>+ {label(item)}</button>)}</div>}
          <input className="field mt-3" aria-label="Search campaign cards" placeholder="Search evidence and ideas…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select className="field mt-2" aria-label="Filter card kind" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All card types</option>{CARD_KINDS.map((item) => <option key={item} value={item}>{label(item)}</option>)}</select>
          <div className="mt-3 grid gap-2">{shownCards.map((record) => <div key={record._id} draggable={canEdit && canvasReady && !reloading} onDragStart={(event) => { if (!canEdit) { event.preventDefault(); return; } event.dataTransfer.setData(DRAG_TYPE, record._id); event.dataTransfer.effectAllowed = "copy"; }} className={cx("rounded-xl border bg-surface p-2.5", selected === record._id ? "border-accent-line" : "border-line", canEdit && "cursor-grab")}>
            <div className="mb-1 flex flex-wrap items-center gap-1"><span className="chip !text-[10px]">{label(record.kind)}</span>{placed.includes(record._id) && <span className="chip chip-info !text-[10px]">Placed</span>}{record.kind === "research" && <span className="text-[10px] text-ink2">{label(record.evidence)}</span>}</div>
            <button className="block w-full break-words text-left text-[13px] font-semibold hover:text-accent-text focus-visible:outline-2 focus-visible:outline-accent-text" onClick={() => chooseCard(record._id)}>{record.title}</button>
            <p className="mt-1 line-clamp-2 break-words text-[11px] text-ink2">{record.body || record.hook || record.hypothesis || "Open record for details"}</p>
            {canEdit && <button className="btn mt-2 w-full !py-1 !text-[11px]" disabled={!canvasReady || reloading} aria-label={`${placed.includes(record._id) ? "Locate" : "Add"} ${record.title} ${placed.includes(record._id) ? "on" : "to"} board`} onClick={() => place(record)}>{placed.includes(record._id) ? "Locate on board" : "Add to board"}</button>}
          </div>)}</div>
          {!shownCards.length && <p className="mt-4 text-[12px] leading-relaxed text-ink2">{data.cards.length ? "No cards match these filters." : canEdit ? "No cards yet. Start with a research observation, creative direction or experiment hypothesis." : "No research cards have been recorded yet."}</p>}
          <p className="mt-4 border-t border-line pt-3 text-[11px] leading-relaxed text-ink2">Use the canvas text and arrow tools for freeform notes and connections. Structured labels reflect saved card records; edit those in the inspector.</p>
        </aside>}
        <div ref={wrap} aria-label="Freeform campaign canvas" className="relative min-h-[420px] min-w-0 flex-1 lg:min-h-0"
          onDragOverCapture={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = canEdit && event.dataTransfer.types.includes(DRAG_TYPE) ? "copy" : "none"; }}
          onDropCapture={(event) => {
            event.preventDefault(); event.stopPropagation();
            if (!canEdit || reloading) return;
            const record = payload.current?.cards.find((item) => item._id === event.dataTransfer.getData(DRAG_TYPE));
            if (record) place(record, event.clientX, event.clientY); else setNotice("Upload raster screenshots in the card inspector with rights and provenance; external files are not dropped directly into this scene.");
          }}>
          <div className="excalidraw-wrap"><Excalidraw key={canvasKey} excalidrawAPI={(canvas: any) => { ex.current = canvas; }} theme={theme} langCode="en" viewModeEnabled={!canEdit || reloading}
            UIOptions={{ canvasActions: { clearCanvas: canEdit && !reloading, loadScene: false, saveToActiveFile: false, export: false }, tools: { image: false } }}
            initialData={{ elements: board.elements as any, appState: { ...(board.appState || {}), viewModeEnabled: !canEdit }, files: board.files || {}, scrollToContent: true }}
            onPaste={(paste) => { if (!editable.current) return false; if ((paste.files && Object.keys(paste.files).length) || paste.mixedContent?.some((item) => item.type === "imageUrl") || paste.elements?.some((element) => element.type === "image")) { setNotice("Attach screenshots through the inspector so rights and provenance are recorded."); return false; } return true; }}
            onChange={(elements, appState, files) => {
              if (replacing.current) return;
              if (firstChange.current && !elements.length && board.elements?.length) return;
              const next: Scene = { elements: elements as unknown as El[], appState: persistedState(appState as unknown as Record<string, unknown>), files: preserveFiles(originalFiles.current, files) };
              const cardIds = next.elements.map(placedCardId).filter((value): value is string => !!value);
              setPlaced((previous) => previous.join("|") === cardIds.join("|") ? previous : cardIds);
              const selection = Object.keys(appState.selectedElementIds || {}).filter((key) => appState.selectedElementIds[key]).sort().join("|");
              if (selection !== selectedOnCanvas.current) {
                selectedOnCanvas.current = selection;
                const picked = next.elements.find((element) => appState.selectedElementIds[String(element.id)] && placedCardId(element));
                const bound = next.elements.find((element) => element.type === "text" && appState.selectedElementIds[String(element.id)] && element.containerId);
                const box = picked || (bound ? next.elements.find((element) => element.id === bound.containerId) : undefined);
                const recordId = box ? placedCardId(box) : null;
                if (recordId && payload.current?.cards.some((item) => item._id === recordId)) chooseRef.current(recordId);
              }
              if (firstChange.current) { firstChange.current = false; scene.current = next; signature.current = sceneSignature(next); setCanvasReady(true); return; }
              if (!editable.current || replacing.current) { scene.current = next; return; }
              trackScene(next);
            }} /></div>
        </div>
        <aside aria-label="Campaign details" className={cx("w-full shrink-0 border-t border-line bg-surface lg:w-[340px] lg:border-t-0 lg:border-l", details ? "lg:overflow-y-auto" : "lg:w-[120px]")}>
          <div className="sticky top-0 z-10 flex flex-wrap gap-1 border-b border-line bg-surface p-2">{(["inspector", "settings", "reviews"] as const).map((item) => <button key={item} className={cx("tab !px-2 !text-[12px]", panel === item && details && "on")} onClick={() => openPanel(item)}>{label(item)}</button>)}<button className="btn ml-auto !px-2 !py-1 !text-[11px]" aria-expanded={details} onClick={() => setDetails((value) => !value)}>{details ? "Hide" : "Show"}</button></div>
          <div className={cx("p-4", !details && "hidden")}>
            {panel === "inspector" && (selectedCard || newKind ? <CardInspector key={selectedCard?._id || `new:${newKind}`} campaignId={id} slug={slug} record={selectedCard} newKind={newKind || "research"} canEdit={canEdit && !reloading} media={media} mediaError={mediaError} reloadMedia={loadMedia} onMedia={(item) => setMedia((previous) => [item, ...previous.filter((row) => row._id !== item._id)])} onSaved={onCardSaved} refresh={refresh} formState={formState} /> : <div><h2 className="text-[14px] font-semibold">Card inspector</h2><p className="mt-2 text-[12px] leading-relaxed text-ink2">Select a card from the library or click its rectangle on the canvas. The inspector reads the real research record, not the canvas label.</p>{canEdit && <button className="btn mt-4" onClick={() => createCard("research")}>+ Research card</button>}</div>)}
            {panel === "settings" && <CampaignSettings campaign={data.campaign} canEdit={canEdit && !reloading} onSaved={onCampaignSaved} refresh={refresh} formState={formState} />}
            {panel === "reviews" && <Reviews data={data} boardAt={currentBoardAt} blocked={sceneUnsaved || remote || structuredDirty || reloading || !canvasReady || !!error} refresh={refresh} formState={formState} onSaved={(review) => { ++fetchVersion.current; if (payload.current) { payload.current = { ...payload.current, reviews: [review, ...payload.current.reviews.filter((item) => item._id !== review._id)] }; setData(payload.current); } void refresh(); }} />}
            {!!formCount && <p className="mt-3 text-[11px] text-warning">Unsaved form changes or a form request are in progress. Polling never replaces your draft.</p>}
          </div>
        </aside>
      </div>
    </>}
  </div>;
}

function CampaignSettings({ campaign, canEdit, onSaved, refresh, formState }: { campaign: Campaign; canEdit: boolean; onSaved: (value: Campaign) => void; refresh: () => Promise<void>; formState: FormState }) {
  const [base, setBase] = useState(campaign);
  const [draft, setDraft] = useState<CampaignDraft>(() => campaignDraft(campaign));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const active = useRef(true);
  const dirty = JSON.stringify(draft) !== JSON.stringify(campaignDraft(base));
  const stale = conflict || campaign.updatedAt !== base.updatedAt;
  useEffect(() => { active.current = true; return () => { active.current = false; formState("settings", false, false); }; }, [formState]);
  useEffect(() => { formState("settings", dirty, busy); }, [dirty, busy, formState]);
  useEffect(() => { if (!dirty && !busy && !conflict) { setBase(campaign); setDraft(campaignDraft(campaign)); } }, [campaign, dirty, busy, conflict]);
  async function save(event: FormEvent) {
    event.preventDefault(); if (!canEdit || busy || stale) return;
    setBusy(true); setError("");
    try {
      const next = await api<Campaign>(`/api/campaigns/${campaign._id}`, { method: "PATCH", body: JSON.stringify({ ...campaignBody(draft), expectedAt: base.updatedAt }) });
      if (!active.current) return;
      setBase(next); setDraft(campaignDraft(next)); setConflict(false); onSaved(next);
    } catch (reason) {
      if (!active.current) return;
      setError(message(reason));
      if (reason instanceof ApiError && reason.status === 409) { setConflict(true); void refresh(); }
    } finally { if (active.current) setBusy(false); }
  }
  function reset() {
    if (busy) return;
    if (conflict && campaign.updatedAt === base.updatedAt) { setError("Refresh records to obtain the newer settings revision before discarding this draft."); void refresh(); return; }
    if (dirty && !confirm("Discard the local settings draft and load the latest fetched record?")) return;
    setBase(campaign); setDraft(campaignDraft(campaign)); setConflict(false); setError("");
  }
  return <form onSubmit={save}>
    <h2 className="mb-3 text-[14px] font-semibold">Campaign settings</h2>
    {stale && <div role="alert" className="mb-3 rounded-lg bg-warning-soft p-3 text-[12px] text-warning">Settings changed elsewhere. Your draft is kept; saves are paused. Download it, refresh records, then load the latest settings.</div>}
    <CampaignFields value={draft} onChange={setDraft} disabled={!canEdit || busy} />
    {error && <p role="alert" className="mt-3 text-[12px] text-danger">{error}</p>}
    {canEdit && <div className="mt-4 grid gap-2"><button className="btn btn-p" disabled={busy || stale || !dirty}>{busy ? "Saving…" : "Save settings"}</button><button type="button" className="btn" disabled={busy} onClick={reset}>Load latest settings / discard draft</button><button type="button" className="btn" onClick={() => downloadJSON({ draft, expectedAt: base.updatedAt }, `${campaign._id}-settings-draft.json`)}>Download settings draft</button></div>}
    <p className="mt-3 text-[11px] text-ink2">Record revision: {displayDate(base.updatedAt)}</p>
  </form>;
}

function CardInspector({ campaignId, slug, record, newKind, canEdit, media, mediaError, reloadMedia, onMedia, onSaved, refresh, formState }: {
  campaignId: string; slug: string; record?: CampaignCard; newKind: CardKind; canEdit: boolean; media: MediaRow[]; mediaError: string;
  reloadMedia: () => Promise<void>; onMedia: (value: MediaRow) => void; onSaved: (value: CampaignCard) => void; refresh: () => Promise<void>; formState: FormState;
}) {
  const [base, setBase] = useState(record);
  const [draft, setDraft] = useState<CardDraft>(() => cardDraft(record, newKind));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [error, setError] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [conflict, setConflict] = useState(false);
  const active = useRef(true);
  const dirty = JSON.stringify(draft) !== JSON.stringify(cardDraft(base, newKind)) || !!file;
  const stale = conflict || (!!record && !!base && record.updatedAt !== base.updatedAt);
  const key = `card:${record?._id || "new"}`;
  useEffect(() => { active.current = true; return () => { active.current = false; formState(key, false, false); }; }, [formState, key]);
  useEffect(() => { formState(key, dirty, busy || uploading); }, [dirty, busy, uploading, key, formState]);
  useEffect(() => { if (record && !dirty && !busy && !uploading && !conflict) { setBase(record); setDraft(cardDraft(record)); } }, [record, dirty, busy, uploading, conflict]);
  const change = (field: keyof CardDraft, value: string) => setDraft((previous) => ({ ...previous, [field]: value }));
  const source = safeSource(draft.sourceURL);
  const attached = media.find((item) => item._id === draft.media);
  async function save(event: FormEvent) {
    event.preventDefault(); if (!canEdit || busy || uploading || stale) return;
    if (file) { setError("Upload the selected screenshot first, or clear it before saving the card."); return; }
    setBusy(true); setError("");
    try {
      const fields = cardBody(draft);
      const next = await api<CampaignCard>(base ? `/api/campaign-cards/${base._id}` : `/api/campaigns/${campaignId}/cards`, {
        method: base ? "PATCH" : "POST", body: JSON.stringify(base ? { ...fields, expectedAt: base.updatedAt } : fields),
      });
      if (!active.current) return;
      setBase(next); setDraft(cardDraft(next)); setConflict(false); onSaved(next);
    } catch (reason) {
      if (!active.current) return;
      setError(message(reason)); if (reason instanceof ApiError && reason.status === 409) { setConflict(true); void refresh(); }
    } finally { if (active.current) setBusy(false); }
  }
  function reset() {
    if (busy || uploading) return;
    if (conflict && record?.updatedAt === base?.updatedAt) { setError("Refresh records to obtain the newer card revision before discarding this draft."); void refresh(); return; }
    if (dirty && !confirm("Discard this local card draft and load the latest fetched record?")) return;
    setBase(record); setDraft(cardDraft(record, newKind)); setFile(null); setFileKey((value) => value + 1); setConflict(false); setError(""); setUploadError("");
  }
  async function upload() {
    if (!canEdit || busy || uploading || !file) return;
    if (!draft.rights.trim()) { setUploadError("Record rights, ownership or permission and provenance before uploading."); return; }
    if (draft.sourceURL.trim() && !source) { setUploadError("Use an HTTP(S) source URL without credentials, or leave it blank for your own material."); return; }
    if (!["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.type) || file.size > 3_000_000 || file.size < 12) { setUploadError("Choose a PNG, JPEG, GIF or WebP image between 12 bytes and 3 MB."); return; }
    setUploading(true); setUploadError("");
    try {
      const dataURL = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error("Unable to read the selected image.")); reader.readAsDataURL(file); });
      const item = await api<MediaRow>(`/api/brands/${encodeURIComponent(slug)}/media`, { method: "POST", body: JSON.stringify({ name: file.name.slice(0, 200), dataURL, rights: [draft.rights.trim(), source ? `Source: ${source}` : "Source: locally supplied file"].join("\n") }) });
      if (!active.current) return;
      onMedia(item); setDraft((previous) => ({ ...previous, media: item._id })); setFile(null); setFileKey((value) => value + 1);
    } catch (reason) { if (active.current) setUploadError(message(reason)); }
    finally { if (active.current) setUploading(false); }
  }
  const area = (field: keyof CardDraft, title: string, rows = 3) => <label className="grid gap-1 text-[12px] font-medium">{title}<textarea className="field resize-y" rows={rows} maxLength={20000} value={draft[field]} onChange={(event) => change(field, event.target.value)} /></label>;
  return <form onSubmit={save} className="grid gap-3">
    <div><h2 className="text-[14px] font-semibold">{base ? "Card inspector" : `New ${newKind} card`}</h2><p className="mt-1 text-[11px] text-ink2">{base ? `Record revision: ${displayDate(base.updatedAt)}` : "Save the record, then add it to your board."}</p></div>
    {stale && <p role="alert" className="rounded-lg bg-warning-soft p-3 text-[12px] text-warning">This record changed elsewhere. Your draft is retained; download it and refresh records before loading the latest card. No blind retry is performed.</p>}
    <fieldset disabled={!canEdit || busy || uploading} className="grid min-w-0 gap-3">
      <label className="grid gap-1 text-[12px] font-medium">Card type<select className="field" value={draft.kind} onChange={(event) => change("kind", event.target.value)}>{CARD_KINDS.map((item) => <option key={item} value={item}>{label(item)}</option>)}</select></label>
      <label className="grid gap-1 text-[12px] font-medium">Title<input className="field" required maxLength={200} value={draft.title} onChange={(event) => change("title", event.target.value)} /></label>
      {area("body", draft.kind === "research" ? "Research observation / evidence" : "Context / notes")}
      <fieldset className="grid gap-3 rounded-xl border border-line p-3"><legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-ink2">Source & evidence</legend>
        <label className="grid gap-1 text-[12px] font-medium">Source URL<input className="field" type="url" maxLength={2000} placeholder="https://…" value={draft.sourceURL} onChange={(event) => change("sourceURL", event.target.value)} /></label>
        <label className="grid gap-1 text-[12px] font-medium">Observed date & time (UTC)<input className="field" type="datetime-local" step="1" value={draft.observedAt ? draft.observedAt.replace(/Z$/, "").slice(0, 19) : ""} onChange={(event) => change("observedAt", event.target.value ? `${event.target.value}Z` : "")} /></label>
        <label className="grid gap-1 text-[12px] font-medium">Evidence classification<select className="field" value={draft.evidence} onChange={(event) => change("evidence", event.target.value)}><option value="hypothesis">Hypothesis — unverified</option><option value="fact">Fact — source and date required</option></select></label>
        {area("rights", "Rights / permission & provenance", 2)}
        <p className="text-[11px] leading-relaxed text-ink2">A source link is evidence, not a licence. Record who owns the material and what use is permitted.</p>
      </fieldset>
      {draft.kind === "creative" && <fieldset className="grid gap-3 rounded-xl border border-line p-3"><legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-ink2">Creative direction</legend>{area("hook", "Hook", 2)}{area("copy", "Copy", 4)}{area("cta", "Call to action", 2)}</fieldset>}
      {draft.kind === "experiment" && <fieldset className="grid gap-3 rounded-xl border border-line p-3"><legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-ink2">Experiment design</legend>{area("hypothesis", "Hypothesis")}{area("variantA", "Variant A", 2)}{area("variantB", "Variant B", 2)}<label className="grid gap-1 text-[12px] font-medium">Metric<input className="field" maxLength={20000} value={draft.metric} onChange={(event) => change("metric", event.target.value)} /></label><div className="grid grid-cols-2 gap-2">{([['target', 'Planned target'], ['actual', 'Actual result']] as const).map(([field, title]) => <label key={field} className="grid gap-1 text-[12px] font-medium">{title}<input className="field" type="number" min="0" max="1000000000000" step="any" placeholder="Not entered" value={draft[field]} onChange={(event) => change(field, event.target.value)} /></label>)}</div>{area("resultNotes", "Result notes")}<p className="text-[11px] text-ink2">Actual results remain blank until you enter measured evidence. Studio does not infer or invent metrics.</p></fieldset>}
      <fieldset className="grid gap-2 rounded-xl border border-line p-3"><legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-ink2">Screenshot / creative media</legend>
        <label className="grid gap-1 text-[12px] font-medium">Brand media<select className="field" value={draft.media} onChange={(event) => change("media", event.target.value)}><option value="">No attachment</option>{draft.media && !attached && <option value={draft.media}>Current attachment</option>}{media.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}</select></label>
        {canEdit && <><label className="grid gap-1 text-[11px] text-ink2">Upload local raster (PNG / JPEG / GIF / WebP, ≤ 3 MB)<input key={fileKey} className="field !text-[11px]" type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={(event) => { setFile(event.target.files?.[0] || null); setUploadError(""); }} /></label><div className="flex flex-wrap gap-2"><button type="button" className="btn !text-[12px]" disabled={!file} onClick={() => void upload()}>Upload with provenance</button>{file && <button type="button" className="btn !text-[12px]" onClick={() => { setFile(null); setFileKey((value) => value + 1); }}>Clear file</button>}</div><p className="text-[11px] text-ink2">Uses the rights/provenance and source fields above. The protected media ID is attached to this card; image bytes are not embedded in the canvas.</p></>}
      </fieldset>
    </fieldset>
    {source && <a className="text-[12px] text-info underline" href={source} target="_blank" rel="noreferrer noopener">Open evidence source ↗</a>}
    {draft.media && <ProtectedMedia key={draft.media} id={draft.media} name={attached?.name || "Attached campaign image"} />}
    {attached && <p className="whitespace-pre-wrap break-words rounded-lg bg-surface-muted p-2 text-[11px] text-ink2">{attached.name} · {(attached.size / 1000).toFixed(0)} KB<br />{attached.rights}</p>}
    {uploading && <p role="status" className="text-[12px] text-ink2">Uploading protected media…</p>}
    {uploadError && <p role="alert" className="text-[12px] text-danger">{uploadError}</p>}
    {mediaError && <div role="alert" className="text-[12px] text-danger">Media library: {mediaError}<button type="button" className="btn mt-1 w-full" onClick={() => void reloadMedia()}>Retry media library</button></div>}
    {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
    {canEdit && <><button className="btn btn-p" disabled={busy || uploading || stale || (!!base && !dirty)}>{busy ? "Saving record…" : base ? "Save card & refresh label" : "Create card record"}</button><button type="button" className="btn" disabled={busy || uploading} onClick={reset}>Load latest card / discard draft</button><button type="button" className="btn" onClick={() => downloadJSON({ draft, expectedAt: base?.updatedAt || null }, `${base?._id || campaignId}-card-draft.json`)}>Download card draft</button></>}
  </form>;
}

function ProtectedMedia({ id, name }: { id: string; name: string }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  if (!/^[a-f\d]{24}$/i.test(id)) return <p className="text-[12px] text-danger">Invalid media reference.</p>;
  return <figure className="overflow-hidden rounded-xl border border-line bg-surface-muted">{failed ? <div role="alert" className="p-3 text-[12px] text-ink2">Protected image could not be loaded.<button type="button" className="btn mt-2 w-full" onClick={() => { setFailed(false); setAttempt((value) => value + 1); }}>Retry preview</button></div> : <img src={`/api/media/${id}?preview=${attempt}`} alt={name} className="max-h-[280px] w-full object-contain" loading="lazy" onError={() => setFailed(true)} />}<figcaption className="break-words p-2 text-[11px] text-ink2">{name} · authenticated preview</figcaption></figure>;
}

function Reviews({ data, boardAt, blocked, refresh, onSaved, formState }: { data: CampaignPayload; boardAt: string; blocked: boolean; refresh: () => Promise<void>; onSaved: (value: CampaignReview) => void; formState: FormState }) {
  const [decision, setDecision] = useState<CampaignReview["decision"]>("comment");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; formState("review", false, false); }; }, [formState]);
  useEffect(() => { formState("review", !!comment || decision !== "comment", busy); }, [comment, decision, busy, formState]);
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy || blocked || !comment.trim()) return;
    setBusy(true); setError("");
    try {
      const review = await api<CampaignReview>(`/api/campaigns/${data.campaign._id}/reviews`, { method: "POST", body: JSON.stringify({ decision, comment: comment.trim(), campaignAt: data.campaign.updatedAt, boardAt, cardsAt: data.cardsAt }) });
      if (!active.current) return;
      setComment(""); setDecision("comment"); onSaved(review);
    } catch (reason) {
      if (!active.current) return;
      setError(reason instanceof ApiError && reason.status === 409 ? "The campaign changed before this review was submitted. Your comment is kept. Refresh and inspect the latest revisions, then submit again deliberately." : message(reason));
      if (reason instanceof ApiError && reason.status === 409) void refresh();
    } finally { if (active.current) setBusy(false); }
  }
  return <section>
    <h2 className="text-[14px] font-semibold">Revision-bound review</h2><p className="mt-2 text-[12px] leading-relaxed text-ink2">Owners, editors and client reviewers can comment, approve or request changes. Approval records a research decision; it never publishes an ad.</p>
    <form className="mt-4 grid gap-3" onSubmit={submit}>
      <label className="grid gap-1 text-[12px] font-medium">Decision<select className="field" value={decision} disabled={busy} onChange={(event) => setDecision(event.target.value as CampaignReview["decision"])}><option value="comment">Comment</option><option value="approve">Approve this revision</option><option value="request-changes">Request changes</option></select></label>
      <label className="grid gap-1 text-[12px] font-medium">Review comment<textarea className="field resize-y" rows={4} maxLength={10000} required value={comment} disabled={busy} onChange={(event) => setComment(event.target.value)} /></label>
      {blocked && <p className="text-[11px] text-warning">Save local canvas / structured form changes and resolve scene conflicts before reviewing. Your comment is retained.</p>}
      {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
      <button className="btn btn-p" disabled={busy || blocked || !comment.trim()}>{busy ? "Submitting…" : "Submit revision-bound review"}</button>
      <button type="button" className="btn" disabled={busy} onClick={() => void refresh()}>Refresh review revisions</button>
      {!!comment && <button type="button" className="btn" onClick={() => downloadJSON({ decision, comment, campaignAt: data.campaign.updatedAt, boardAt, cardsAt: data.cardsAt }, `${data.campaign._id}-review-draft.json`)}>Download review draft</button>}
    </form>
    <details className="mt-4 text-[10px] text-ink2"><summary className="cursor-pointer">Current revisions</summary><p className="mt-1 break-all">Campaign: {data.campaign.updatedAt}<br />Board: {boardAt}<br />Cards: {data.cardsAt}</p></details>
    <h3 className="mt-6 border-t border-line pt-4 text-[12px] font-semibold">Review timeline ({data.reviews.length})</h3>
    <ol className="mt-3 grid gap-3">{data.reviews.map((review) => {
      const stale = reviewIsStale(review, data, boardAt);
      return <li key={review._id} className="rounded-xl border border-line p-3"><div className="flex flex-wrap gap-1"><span className={cx("chip", review.decision === "approve" && !stale ? "chip-info" : "")}>{label(review.decision)}</span><span className={cx("chip", stale && "chip-warning")}>{stale ? "Stale revision" : "Current revision"}</span></div><p className="mt-2 text-[12px] font-semibold">{review.userName}</p><p className="mt-1 whitespace-pre-wrap break-words text-[12px] leading-relaxed">{review.comment}</p><p className="mt-2 text-[10px] text-ink2">{displayDate(review.createdAt)}</p><details className="mt-2 text-[10px] text-ink2"><summary className="cursor-pointer">Reviewed revisions</summary><p className="mt-1 break-all">Campaign: {review.campaignAt}<br />Board: {review.boardAt}<br />Cards: {review.cardsAt}</p></details></li>;
    })}</ol>
    {!data.reviews.length && <p className="mt-3 text-[12px] text-ink2">No reviews yet. The first review will be pinned to the current campaign, board and card revisions.</p>}
  </section>;
}

"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "@excalidraw/excalidraw/index.css";
import { api, cx, debounce, useApi } from "@/lib/client";
import { card, rect, text, repairScene } from "@/lib/board-elements";
import { ThemeToggle, useTheme } from "@/lib/theme";

const Excalidraw = dynamic(
  () => import("@excalidraw/excalidraw").then((m) => m.Excalidraw),
  { ssr: false, loading: () => <div className="grid h-full place-items-center text-[13px] text-ink2">Loading canvas…</div> },
);

type VideoRow = { _id: string; code: string; title: string; date: string; pillar?: string; series?: string; status: string; format?: string; duration?: number };
type Payload = { board: any; brand: any; video: VideoRow | null; videos: VideoRow[] };

export function BoardCanvas({ slug, id }: { slug: string; id: string }) {
  const { theme } = useTheme();
  const { data, error, loading, reload } = useApi<Payload>(`/api/boards/${id}`, 0);
  const { data: meta } = useApi<{ updatedAt: string; updatedBy: string }>(`/api/boards/${id}/meta`, 12000);

  const ex = useRef<any>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const dirty = useRef(false);
  const firstChange = useRef(true);
  const lastScene = useRef("");
  const needsFit = useRef(true);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [savedAt, setSavedAt] = useState("");
  const [serverAt, setServerAt] = useState("");
  const [remote, setRemote] = useState(false);
  const [openRail, setOpenRail] = useState(true);

  const board = data?.board;
  const videos = data?.videos || [];

  const flush = useCallback(async () => {
    const canvas = ex.current;
    if (!canvas || firstChange.current) return;
    setSaveState("saving");
    try {
      const signature = lastScene.current;
      const result = await api<{ at: string }>(`/api/boards/${id}`, {
        method: "PUT",
        body: JSON.stringify({ elements: canvas.getSceneElements(), appState: canvas.getAppState(), files: canvas.getFiles() }),
      });
      dirty.current = lastScene.current !== signature;
      setServerAt(result.at);
      setRemote(false);
      setSaveState("saved");
      setSavedAt(new Date().toLocaleTimeString());
    } catch { setSaveState("error") }
  }, [id]);

  const scheduleSave = useMemo(() => debounce(() => { if (dirty.current) flush() }, 900), [flush]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); flush() }
    };
    const onLeave = () => {
      const canvas = ex.current;
      if (!dirty.current || !canvas || firstChange.current) return;
      const blob = new Blob(
        [JSON.stringify({ elements: canvas.getSceneElements(), appState: canvas.getAppState(), files: canvas.getFiles() })],
        { type: "application/json" },
      );
      navigator.sendBeacon?.(`/api/boards/${id}`, blob);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onLeave);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("beforeunload", onLeave) };
  }, [flush, id]);

  useEffect(() => {
    if (!meta?.updatedAt) return;
    const mine = serverAt || board?.updatedAt;
    if (mine && Date.parse(meta.updatedAt) > Date.parse(mine)) setRemote(true);
  }, [meta?.updatedAt, serverAt, board?.updatedAt]);

  if (loading && !data) return <main className="grid h-screen place-items-center text-[13px] text-ink2">Loading board…</main>;
  if (error || !board) {
    return (
      <main className="mx-auto max-w-lg px-6 py-16">
        <div className="card"><div className="bd">
          <p className="font-semibold text-danger">Board unavailable</p>
          <p className="mt-1 text-[13px] text-ink2">{error || "not found"}</p>
          <Link className="btn mt-3" href={`/b/${slug}`}>Back to {slug}</Link>
        </div></div>
      </main>
    );
  }

  const pillarColor = (p?: string) => (data!.brand.pillars || []).find((x: any) => x.id === p)?.color || data!.brand.palette?.accent || "#f47b20";

  function place(v: VideoRow, clientX: number, clientY: number) {
    const canvas = ex.current, box = wrapRef.current?.getBoundingClientRect();
    if (!canvas || !box) return;
    const { scrollX, scrollY, zoom } = canvas.getAppState();
    const x = (clientX - box.left - scrollX) / zoom.value - 125;
    const y = (clientY - box.top - scrollY) / zoom.value - 60;
    const color = pillarColor(v.pillar);
    const [b, label] = card(x, y, 250, 120, `${v.date?.slice(5) || ""}  ${v.code}\n${v.title}`, { backgroundColor: `${color}14`, strokeColor: color });
    canvas.updateScene({ elements: [...(canvas.getSceneElements() as any[]), b, label] });
    canvas.setActiveTool({ type: "selection" });
  }

  function add(kind: "note" | "text" | "panel", value = "") {
    const canvas = ex.current, box = wrapRef.current?.getBoundingClientRect();
    if (!canvas || !box) return;
    const { scrollX, scrollY, zoom } = canvas.getAppState();
    const x = (box.width / 2 - scrollX) / zoom.value;
    const y = (box.height / 2 - scrollY) / zoom.value;
    const els = canvas.getSceneElements() as any[];
    const add_ = kind === "note" ? card(x - 110, y - 70, 220, 140, value || "New note", { backgroundColor: value ? "#f3f0ff" : "#fff8e1", strokeColor: value ? "#6e56cf" : "#e0c46c" })
      : kind === "text" ? [text(x, y, value || "Type here", { fontSize: 20 })]
      : [rect(x - 200, y - 130, 400, 260, { strokeColor: "#c9c9d1", strokeStyle: "dashed" })];
    canvas.updateScene({ elements: [...els, ...add_] });
    canvas.setActiveTool({ type: kind === "text" ? "text" : "selection" });
  }

  async function pushToCanvas(elements: any[], files?: any) {
    const canvas = ex.current;
    if (!canvas) return;
    firstChange.current = true;
    needsFit.current = true;
    canvas.updateScene({ elements: repairScene(elements) });
    if (files) canvas.addFiles(Object.values(files));
    dirty.current = false;
    setSaveState("idle");
    setRemote(false);
  }

  async function seed() {
    if (!confirm("Replace everything on this canvas with the frames from the beat sheet? Unsaved edits are lost.")) return;
    const r = await api<any>(`/api/boards/${id}/seed`, { method: "POST", body: JSON.stringify({ replace: true }) }).catch((e) => ({ error: e.message }));
    if (r?.error) { alert(r.error); return }
    await pushToCanvas(r.elements);
    setServerAt(r.at);
  }

  async function loadTheirs() {
    const fresh = await api<Payload>(`/api/boards/${id}`).catch(() => null);
    if (fresh) {
      await pushToCanvas(fresh.board.elements, fresh.board.files);
      setServerAt(fresh.board.updatedAt);
    }
  }

  async function push(mode: "notes" | "beats") {
    const r = await api<any>(`/api/boards/${id}/push`, { method: "POST", body: JSON.stringify({ mode }) }).catch((e) => ({ error: e.message }));
    alert(r?.error ? `Push failed: ${r.error}` : `${r.beats} beats → ${r.video} ${mode === "notes" ? "notes" : "script"}${r.status_changed ? `, status ${r.from} → ${r.to}` : ""}`);
  }

  return (
    <div className="flex h-screen flex-col">
      <header className="flex shrink-0 items-center gap-3 border-b border-line bg-surface-overlay px-4 py-2.5 backdrop-blur">
        <Link href={`/b/${slug}`} className="chip shrink-0 hover:bg-surface-hover">← {data!.brand.name}</Link>
        <input
          className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-[15px] font-semibold tracking-tight outline-none hover:border-line focus:border-orange-400"
          defaultValue={board.name}
          onBlur={(e) => e.target.value !== board.name && api(`/api/boards/${board._id}`, { method: "PATCH", body: JSON.stringify({ name: e.target.value }) }).catch(() => {})}
        />
        <span className="chip shrink-0">{board.kind}</span>
        {data!.video && <span className="chip shrink-0 !bg-accent-soft !text-accent-text">{data!.video.code}</span>}
        <span className={cx("shrink-0 text-[12px]", saveState === "error" ? "text-danger" : "text-ink2")}>
          {saveState === "saving" ? "saving…" : saveState === "saved" ? `saved ${savedAt}` : saveState === "error" ? "save failed — retry" : "up to date"}
        </span>
        <ThemeToggle className="shrink-0" />
        <button className="btn shrink-0" onClick={() => ex.current?.scrollToContent(undefined, { fitToContent: true, animate: false })}>Fit board</button>
        <button className="btn shrink-0" onClick={() => setOpenRail((o) => !o)}>{openRail ? "Hide panel" : "Panel"}</button>
      </header>

      {remote && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line bg-info-soft px-4 py-2 text-[12.8px] text-info">
          <span>This board changed elsewhere ({meta?.updatedBy || "agent"} · {meta?.updatedAt?.slice(0, 16).replace("T", " ")}).</span>
          <button className="btn !py-1" onClick={loadTheirs}>Load theirs</button>
          <button className="btn !py-1" onClick={() => setRemote(false)}>Keep mine</button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {openRail && (
          <aside className="flex w-[330px] shrink-0 flex-col gap-4 overflow-y-auto border-r border-line bg-surface-overlay p-3">
            <section>
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink2">Add blocks</h3>
              <div className="flex flex-wrap gap-1.5">
                <button className="btn" onClick={() => add("note")}>Sticky</button>
                <button className="btn" onClick={() => add("panel")}>Panel</button>
                <button className="btn" onClick={() => add("text")}>Text</button>
              </div>
              <p className="mt-2 text-[11.8px] leading-relaxed text-ink2">
                Double-click any shape to write in it. Pick the arrow tool and drag from one card’s edge to another — the link survives
                moving both. Frames group and clip a scene the way FigJam sections do.
              </p>
            </section>

            <VideoPicker videos={videos} onAdd={(v: VideoRow) => add("note", `${v.code}\n${v.title}`)} />

            <section>
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink2">Board</h3>
              <button className="btn w-full" onClick={flush}>Save now · Ctrl+S</button>
              {data!.video && <>
                <button className="btn mt-1.5 w-full" onClick={seed}>Re-seed frames from the beat sheet</button>
                <button className="btn mt-1.5 w-full" onClick={() => push("notes")}>Push outline → notes</button>
                <button className="btn mt-1.5 w-full" onClick={() => push("beats")}>Push outline → beat sheet</button>
              </>}
              <p className="mt-2 text-[11.8px] leading-relaxed text-ink2">
                The scene is stored verbatim as JSON on this board, so the agent can read it, add frames, or wire arrows — and you get the
                banner above before anything replaces your screen.
              </p>
            </section>
          </aside>
        )}

        <div ref={wrapRef} className="relative min-w-0 flex-1"
          onDragOver={(e) => { if (e.dataTransfer.types.includes("application/x-studio-video")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy" } }}
          onDrop={(e) => {
            const code = e.dataTransfer.getData("application/x-studio-video");
            if (!code) return;
            e.preventDefault();
            const v = videos.find((x) => x.code === code);
            if (v) place(v, e.clientX, e.clientY);
          }}>
          <div className="excalidraw-wrap">
            <Excalidraw
              excalidrawAPI={(canvas: any) => {
                if (ex.current !== canvas) { firstChange.current = true; needsFit.current = true; }
                ex.current = canvas;
              }}
              theme={theme}
              langCode="en"
              initialData={{
                elements: repairScene(board.elements || []),
                appState: { viewModeEnabled: false, ...(board.appState || {}) },
                files: board.files || {},
                scrollToContent: true,
              }}
              onChange={(elements) => {
                if (firstChange.current && !elements.length && board.elements?.length) return;
                const signature = JSON.stringify(elements.map((element) => [element.id, element.version, element.versionNonce, element.isDeleted]));
                if (needsFit.current && elements.length && ex.current) {
                  needsFit.current = false;
                  requestAnimationFrame(() => ex.current?.scrollToContent(elements, { fitToContent: true, animate: false }));
                }
                if (firstChange.current) { firstChange.current = false; lastScene.current = signature; return }
                if (lastScene.current === signature) return;
                lastScene.current = signature;
                dirty.current = true;
                scheduleSave();
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function VideoPicker({ videos, onAdd }: { videos: VideoRow[]; onAdd: (v: VideoRow) => void }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? videos.filter((v) => (v.code + v.title + (v.pillar || "") + (v.series || "")).toLowerCase().includes(s)) : videos;
    return list.slice(0, 60);
  }, [videos, q]);

  return (
    <section>
      <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink2">Videos — drag onto the canvas</h3>
      <input className="field" placeholder="Filter titles, ids, series…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="mt-2 grid gap-1.5">
        {shown.map((v) => (
          <div key={v._id} draggable
            onDragStart={(e) => { e.dataTransfer.setData("application/x-studio-video", v.code); e.dataTransfer.effectAllowed = "copy" }}
            className="group flex cursor-grab items-start gap-2 rounded-xl border border-line bg-surface px-2.5 py-2 text-[12.6px] hover:shadow-sm active:cursor-grabbing">
            <span className="mt-[2px] text-ink2">⠿</span>
            <span className="min-w-0">
              <span className="block truncate font-semibold">{v.title}</span>
              <span className="text-ink2">{v.code} · {v.date?.slice(5)} · {v.status}</span>
            </span>
            <button className="ml-auto shrink-0 rounded bg-surface-muted px-1.5 text-[11px] opacity-0 group-hover:opacity-100" onClick={() => onAdd(v)}>add</button>
          </div>
        ))}
        {!shown.length && <p className="text-[12px] text-ink2">Nothing matches “{q}”.</p>}
      </div>
    </section>
  );
}

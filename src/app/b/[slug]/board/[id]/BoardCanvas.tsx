"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "@excalidraw/excalidraw/index.css";
import { api, ApiError, cx, getSession, useApi, type Session } from "@/lib/client";
import { useSession } from "@/lib/session-client";
import { card, rect, text, repairScene } from "@/lib/board-elements";
import { ThemeToggle, useTheme } from "@/lib/theme";

const Excalidraw = dynamic(
  () => import("@excalidraw/excalidraw").then((m) => m.Excalidraw),
  { ssr: false, loading: () => <div className="grid h-full place-items-center text-[13px] text-ink2">Loading canvas…</div> },
);

type VideoRow = { _id: string; code: string; title: string; date: string; pillar?: string; series?: string; status: string; format?: string; duration?: number };
type Payload = { board: any; brand: any; video: VideoRow | null; videos: VideoRow[] };
type Scene = { elements: readonly any[]; appState: Record<string, any>; files: Record<string, any> };
type Remote = { at?: string; by?: string };
type SaveState = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";
const KEEPALIVE_LIMIT = 64 * 1024;
const STATE_KEYS = ["theme", "viewModeEnabled", "viewBackgroundColor", "scrollX", "scrollY", "zoom", "currentItemStrokeColor", "currentItemBackgroundColor", "currentItemRoughness", "currentItemStrokeWidth", "currentItemFontSize", "currentItemFontFamily"];

// Match the server's persisted-state allowlist, without transient/circular editor state.
function persistedState(state: Record<string, any> = {}) {
  return Object.fromEntries(STATE_KEYS.filter((key) => state[key] !== undefined).map((key) => [key, state[key]]));
}

function boardScene(board: any): Scene {
  return { elements: board.elements || [], appState: persistedState(board.appState || {}), files: board.files || {} };
}

function preserveFiles(previous: Record<string, any>, current: Record<string, any>) {
  const files = { ...previous };
  for (const [id, file] of Object.entries(current)) {
    const old = previous[id];
    // Excalidraw refreshes retrieval metadata. Keep unchanged legacy records verbatim:
    // the API deliberately exempts these from validation of *new* raster images.
    files[id] = old && file && old.id === file.id && old.dataURL === file.dataURL && old.mimeType === file.mimeType ? old : file;
  }
  return files;
}

function sceneSignature(scene: Scene) {
  return JSON.stringify({
    elements: scene.elements.map((element) => [element.id, element.version, element.versionNonce, element.isDeleted]),
    appState: scene.appState,
    files: Object.entries(scene.files).map(([id, file]) => [id, file.version, file.created, file.mimeType]),
  });
}

export function BoardCanvas(props: { slug: string; id: string }) {
  // Navigation to another board must not reuse a revision, timer or in-flight scene.
  return <BoardEditor key={props.id} {...props} />;
}

function BoardEditor({ slug, id }: { slug: string; id: string }) {
  const { theme } = useTheme();
  const { canEdit, user } = useSession();
  const { data, error, loading } = useApi<Payload>(`/api/boards/${id}`, 0);
  const { data: meta } = useApi<{ updatedAt: string; updatedBy: string }>(`/api/boards/${id}/meta`, 12000);
  const [freshData, setFreshData] = useState<Payload | null>(null);
  const payload = freshData || data;
  const board = payload?.board;
  const videos = payload?.videos || [];

  const ex = useRef<any>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const editable = useRef(canEdit);
  editable.current = canEdit;
  const dirty = useRef(false);
  const editVersion = useRef(0);
  const firstChange = useRef(true);
  const lastScene = useRef("");
  const needsFit = useRef(true);
  const revision = useRef("");
  const storedScene = useRef<Scene>({ elements: [], appState: {}, files: {} });
  const serverScene = useRef("");
  const conflict = useRef<Remote | null>(null);
  const flight = useRef<Promise<boolean> | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushRef = useRef<(keepalive?: boolean) => Promise<boolean>>(async () => false);
  const session = useRef<Session | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedAt, setSavedAt] = useState("");
  const [serverAt, setServerAt] = useState("");
  const [remote, setRemote] = useState<Remote | null>(null);
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState(false);
  const [canvasVersion, setCanvasVersion] = useState(0);
  const [boardName, setBoardName] = useState("");
  const [openRail, setOpenRail] = useState(true);

  const cancelSave = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const scheduleSave = useCallback(() => {
    cancelSave();
    if (!editable.current || conflict.current || busy.current || !mounted.current) return;
    timer.current = setTimeout(() => { timer.current = null; void flushRef.current(); }, 900);
  }, [cancelSave]);

  const markRemote = useCallback((change: Remote) => {
    conflict.current = change;
    cancelSave();
    setRemote(change);
    if (editable.current) setSaveState("conflict");
  }, [cancelSave]);

  useEffect(() => {
    if (!data?.board || revision.current) return;
    revision.current = data.board.updatedAt;
    storedScene.current = boardScene(data.board);
    serverScene.current = JSON.stringify(storedScene.current);
    setServerAt(data.board.updatedAt);
    setBoardName(data.board.name);
  }, [data]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; cancelSave(); };
  }, [cancelSave]);

  // Cache a verified token while the page is alive; unload must not depend on a
  // second asynchronous session request completing before its keepalive PUT.
  useEffect(() => {
    let active = true;
    session.current = null;
    const refresh = async () => {
      try {
        const verified = await getSession();
        if (active) session.current = verified.user.id === user?.id ? verified : null;
      } catch { if (active) session.current = null; }
    };
    if (canEdit) void refresh();
    window.addEventListener("focus", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); };
  }, [canEdit, user?.id]);

  const readScene = useCallback((): Scene | null => {
    const canvas = ex.current;
    if (!canvas || firstChange.current) return null;
    return {
      elements: canvas.getSceneElementsIncludingDeleted(),
      appState: persistedState({ ...canvas.getAppState(), viewModeEnabled: false }),
      files: preserveFiles(storedScene.current.files, canvas.getFiles()),
    };
  }, []);

  const flush = useCallback(async (keepalive = false): Promise<boolean> => {
    if (flight.current) return flight.current;
    if (!dirty.current) return true;
    if (!editable.current || conflict.current || busy.current || !revision.current || !mounted.current) return false;
    const scene = readScene();
    if (!scene) return false;
    // Freeze both the scene and the acknowledged revision before starting I/O.
    const content = JSON.stringify(scene);
    const body = JSON.stringify({ ...scene, expectedAt: revision.current });
    const version = editVersion.current;
    const verified = session.current;
    if (keepalive && (!verified?.csrfToken || !["owner", "editor"].includes(verified.user.role) || new Blob([body]).size > KEEPALIVE_LIMIT)) {
      setNotice("Unsaved scene cannot be flushed safely on exit (64 KB limit or session unavailable). Keep this page open and use Save now.");
      return false;
    }
    cancelSave();
    setSaveState("saving");
    setNotice("");
    const task = (async () => {
      let saved = false;
      try {
        let result: { at: string };
        if (keepalive) {
          const response = await fetch(`/api/boards/${id}`, {
            method: "PUT", credentials: "same-origin", cache: "no-store", keepalive: true,
            headers: { "content-type": "application/json", accept: "application/json", "x-csrf-token": verified!.csrfToken },
            body,
          });
          const value = await response.json().catch(() => ({}));
          if (!response.ok) throw new ApiError(value.error || "Unable to save before leaving. Keep this page open.", response.status);
          result = value;
        } else {
          result = await api<{ at: string }>(`/api/boards/${id}`, { method: "PUT", body });
        }
        if (!result.at || !Number.isFinite(Date.parse(result.at))) throw new Error("Save returned no valid revision. Reload before saving again.");
        if (!mounted.current) return false;
        revision.current = result.at;
        storedScene.current = JSON.parse(content);
        serverScene.current = content;
        setServerAt(result.at);
        dirty.current = editVersion.current !== version;
        // Polling may have observed this very save. Only dismiss a revision that
        // is no newer than the one just acknowledged; never dismiss a newer edit.
        if (conflict.current?.at && Date.parse(conflict.current.at) <= Date.parse(result.at)) {
          conflict.current = null;
          setRemote(null);
        }
        saved = true;
        setSaveState(conflict.current ? "conflict" : dirty.current ? "dirty" : "saved");
        setSavedAt(new Date().toLocaleTimeString());
        return !conflict.current;
      } catch (e) {
        if (!mounted.current) return false;
        // Do not clear dirty or adopt a remote revision on failed/ambiguous saves.
        if (e instanceof ApiError && e.status === 409) {
          markRemote(conflict.current || {});
          setNotice("Save conflict. Your local scene is retained; autosave is paused. Download it before loading theirs.");
        } else {
          setSaveState("error");
          setNotice(e instanceof Error ? e.message : "Save failed. Your local scene is still unsaved.");
        }
        return false;
      } finally {
        flight.current = null;
        // Changes arriving during the request have their own generation and must
        // be saved against its returned revision, even if their timer fired early.
        if (saved && dirty.current && !conflict.current) scheduleSave();
      }
    })();
    flight.current = task;
    return task;
  }, [cancelSave, id, markRemote, readScene, scheduleSave]);
  flushRef.current = flush;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (editable.current) void flushRef.current();
      }
    };
    const onLeave = (e: BeforeUnloadEvent) => {
      if (!dirty.current && !flight.current) return;
      // Keepalive is best effort, not proof of delivery. Warn until acknowledged,
      // especially for large embedded images, conflicts or an unavailable token.
      e.preventDefault();
      e.returnValue = "";
      if (dirty.current && !flight.current && !busy.current && !conflict.current && editable.current) {
        void flushRef.current(true);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onLeave);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("beforeunload", onLeave); };
  }, []);

  useEffect(() => {
    if (meta?.updatedAt && serverAt && Date.parse(meta.updatedAt) > Date.parse(revision.current)) {
      markRemote({ at: meta.updatedAt, by: meta.updatedBy });
    }
  }, [meta?.updatedAt, meta?.updatedBy, serverAt, markRemote]);

  function lock() {
    if (busy.current || flight.current) { setNotice("Wait for the current operation to finish, then try again."); return false; }
    busy.current = true;
    cancelSave();
    setWorking(true);
    setNotice("");
    return true;
  }

  function unlock() {
    busy.current = false;
    if (!mounted.current) return;
    setWorking(false);
    if (dirty.current && !conflict.current) scheduleSave();
  }

  function applyBoard(next: Payload) {
    // Remount to replace files AND undo history, not just elements. No stale
    // image from the discarded local scene can leak into the next autosave.
    cancelSave();
    ex.current = null;
    firstChange.current = true;
    needsFit.current = true;
    lastScene.current = "";
    dirty.current = false;
    revision.current = next.board.updatedAt;
    storedScene.current = boardScene(next.board);
    serverScene.current = JSON.stringify(storedScene.current);
    conflict.current = null;
    setFreshData(next);
    setBoardName(next.board.name);
    setServerAt(next.board.updatedAt);
    setRemote(null);
    setSaveState("idle");
    setCanvasVersion((value) => value + 1);
  }

  function downloadLocal() {
    const scene = readScene();
    if (!scene) { setNotice("Wait for the canvas to finish loading."); return; }
    const blob = new Blob([JSON.stringify({ type: "excalidraw", version: 2, source: window.location.origin, ...scene, baseRevision: revision.current })], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${slug.replace(/[^a-z0-9_-]/gi, "-")}-${id}-local.excalidraw`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    setNotice("Local scene download requested. Autosave remains paused while the board has a conflict.");
  }

  async function loadTheirs() {
    if (busy.current || flight.current) { setNotice("Wait for the current operation to finish before replacing the scene."); return; }
    if ((canEdit || dirty.current) && !confirm("Load the server scene? This discards your local scene and undo history. Download local scene first if you want to keep it.")) return;
    if (!lock()) return;
    try {
      const fresh = await api<Payload>(`/api/boards/${id}`);
      if (mounted.current) applyBoard(fresh);
    } catch (e) { if (mounted.current) setNotice(e instanceof Error ? e.message : "Unable to load the server scene. Local scene retained."); }
    finally { unlock(); }
  }

  async function seed() {
    if (!editable.current || conflict.current || !revision.current) return;
    if (busy.current || flight.current) { setNotice("Wait for the current operation to finish before seeding."); return; }
    if (!confirm("Replace everything on this canvas with the beat sheet? Unsaved edits and undo history are lost. Download local scene first to keep a copy.")) return;
    if (!lock()) return;
    try {
      const result = await api<{ elements: any[]; at: string }>(`/api/boards/${id}/seed`, {
        method: "POST", body: JSON.stringify({ replace: true, expectedAt: revision.current }),
      });
      if (mounted.current && payload) applyBoard({ ...payload, board: { ...payload.board, ...storedScene.current, elements: result.elements, updatedAt: result.at } });
    } catch (e) {
      if (mounted.current) {
        if (e instanceof ApiError && e.status === 409) markRemote(conflict.current || {});
        setNotice(e instanceof Error ? e.message : "Seed failed. Local scene retained.");
      }
    } finally { unlock(); }
  }

  async function rename() {
    if (!editable.current || conflict.current || !board || boardName === board.name || !lock()) return;
    try {
      // PATCH does not accept expectedAt. It only changes metadata. Compare its
      // returned scene with the last acknowledged scene before adopting its clock.
      const renamed = await api<any>(`/api/boards/${id}`, { method: "PATCH", body: JSON.stringify({ name: boardName }) });
      if (!mounted.current) return;
      if (JSON.stringify(boardScene(renamed)) === serverScene.current) {
        revision.current = renamed.updatedAt;
        setServerAt(renamed.updatedAt);
        // Polling can mutate this ref while PATCH is awaiting its response.
        const observed = conflict.current as Remote | null;
        if (observed?.at && Date.parse(observed.at) <= Date.parse(renamed.updatedAt)) {
          conflict.current = null;
          setRemote(null);
          setSaveState(dirty.current ? "dirty" : "idle");
        }
      } else {
        markRemote({ at: renamed.updatedAt, by: renamed.updatedBy });
        setNotice("The name was saved, but the scene changed elsewhere. Local scene retained; load theirs before further saves.");
      }
      setFreshData((previous) => ({ ...(previous || payload!), board: { ...(previous || payload!).board, name: renamed.name } }));
      setBoardName(renamed.name);
    } catch (e) { if (mounted.current) setNotice(e instanceof Error ? e.message : "Rename failed."); }
    finally { unlock(); }
  }

  async function push(mode: "notes" | "beats") {
    if (!editable.current || conflict.current || busy.current) return;
    if (!await flush() || dirty.current || conflict.current) { setNotice("Save all local edits and resolve conflicts before pushing the outline."); return; }
    if (!lock()) return;
    try {
      const result = await api<any>(`/api/boards/${id}/push`, { method: "POST", body: JSON.stringify({ mode }) });
      if (mounted.current) setNotice(`${result.beats} beats → ${result.video} ${mode === "notes" ? "notes" : "script"}${result.status_changed ? `, status ${result.from} → ${result.status}` : ""}`);
    } catch (e) { if (mounted.current) setNotice(e instanceof Error ? e.message : "Push failed."); }
    finally { unlock(); }
  }

  if (loading && !payload) return <main className="grid h-screen place-items-center text-[13px] text-ink2">Loading board…</main>;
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

  const pillarColor = (p?: string) => (payload!.brand.pillars || []).find((x: any) => x.id === p)?.color || payload!.brand.palette?.accent || "#f47b20";

  function place(v: VideoRow, clientX: number, clientY: number) {
    const canvas = ex.current, box = wrapRef.current?.getBoundingClientRect();
    if (!editable.current || busy.current || !canvas || !box) return;
    const { scrollX, scrollY, zoom } = canvas.getAppState();
    const x = (clientX - box.left - scrollX) / zoom.value - 125;
    const y = (clientY - box.top - scrollY) / zoom.value - 60;
    const color = pillarColor(v.pillar);
    const [b, label] = card(x, y, 250, 120, `${v.date?.slice(5) || ""}  ${v.code}\n${v.title}`, { backgroundColor: `${color}14`, strokeColor: color });
    canvas.updateScene({ elements: [...canvas.getSceneElementsIncludingDeleted(), b, label] });
    canvas.setActiveTool({ type: "selection" });
  }

  function add(kind: "note" | "text" | "panel", value = "") {
    const canvas = ex.current, box = wrapRef.current?.getBoundingClientRect();
    if (!editable.current || busy.current || !canvas || !box) return;
    const { scrollX, scrollY, zoom } = canvas.getAppState();
    const x = (box.width / 2 - scrollX) / zoom.value;
    const y = (box.height / 2 - scrollY) / zoom.value;
    const els = canvas.getSceneElementsIncludingDeleted() as any[];
    const added = kind === "note" ? card(x - 110, y - 70, 220, 140, value || "New note", { backgroundColor: value ? "#f3f0ff" : "#fff8e1", strokeColor: value ? "#6e56cf" : "#e0c46c" })
      : kind === "text" ? [text(x, y, value || "Type here", { fontSize: 20 })]
      : [rect(x - 200, y - 130, 400, 260, { strokeColor: "#c9c9d1", strokeStyle: "dashed" })];
    canvas.updateScene({ elements: [...els, ...added] });
    canvas.setActiveTool({ type: kind === "text" ? "text" : "selection" });
  }

  return (
    <div className="flex h-screen flex-col">
      <header className="flex shrink-0 items-center gap-3 border-b border-line bg-surface-overlay px-4 py-2.5 backdrop-blur">
        <Link href={`/b/${slug}`} className="chip shrink-0 hover:bg-surface-hover" onClick={(e) => { if ((dirty.current || flight.current) && !confirm("Leave with unsaved local edits? Stay here to save or download your scene first.")) e.preventDefault(); }}>← {payload!.brand.name}</Link>
        {canEdit ? <input
          aria-label="Board name"
          className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-[15px] font-semibold tracking-tight outline-none hover:border-line focus:border-orange-400"
          value={boardName} disabled={working || !!remote}
          onChange={(e) => setBoardName(e.target.value)} onBlur={() => void rename()}
        /> : <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{board.name}</h1>}
        <span className="chip shrink-0">{board.kind}</span>
        {payload!.video && <span className="chip shrink-0 !bg-accent-soft !text-accent-text">{payload!.video.code}</span>}
        <span role="status" className={cx("shrink-0 text-[12px]", saveState === "error" || saveState === "conflict" ? "text-danger" : "text-ink2")}>
          {!canEdit ? "Read-only" : saveState === "saving" ? "saving…" : saveState === "saved" ? `saved ${savedAt}` : saveState === "conflict" ? "conflict — local scene kept" : saveState === "error" ? "save failed — local scene kept" : saveState === "dirty" ? "unsaved changes" : "up to date"}
        </span>
        <ThemeToggle className="shrink-0" />
        <button className="btn shrink-0" onClick={() => ex.current?.scrollToContent(undefined, { fitToContent: true, animate: false })}>Fit board</button>
        <button className="btn shrink-0" onClick={() => setOpenRail((o) => !o)}>{openRail ? "Hide panel" : "Panel"}</button>
      </header>

      {remote && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line bg-info-soft px-4 py-2 text-[12.8px] text-info">
          <span>This board changed elsewhere{remote.by ? ` (${remote.by}${remote.at ? ` · ${remote.at.slice(0, 16).replace("T", " ")}` : ""}).` : "."} {canEdit && "Autosave is paused; your local scene is retained."}</span>
          <button className="btn !py-1" disabled={working || saveState === "saving"} onClick={() => void loadTheirs()}>Load theirs</button>
          {canEdit && <>
            <button className="btn !py-1" onClick={downloadLocal}>Download local scene</button>
            <button className="btn !py-1" onClick={() => setNotice("Your local scene is kept. Autosave stays paused: download it before Load theirs. Keep mine never overwrites the server or advances your revision.")}>Keep mine</button>
          </>}
        </div>
      )}
      {notice && <p role="alert" className="shrink-0 border-b border-line px-4 py-2 text-[12.8px] text-ink2">{notice}</p>}

      <div className="flex min-h-0 flex-1">
        {openRail && (
          <aside className="flex w-[330px] shrink-0 flex-col gap-4 overflow-y-auto border-r border-line bg-surface-overlay p-3">
            {canEdit && <section>
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink2">Add blocks</h3>
              <div className="flex flex-wrap gap-1.5">
                <button className="btn" disabled={working} onClick={() => add("note")}>Sticky</button>
                <button className="btn" disabled={working} onClick={() => add("panel")}>Panel</button>
                <button className="btn" disabled={working} onClick={() => add("text")}>Text</button>
              </div>
              <p className="mt-2 text-[11.8px] leading-relaxed text-ink2">
                Double-click any shape to write in it. Pick the arrow tool and drag from one card’s edge to another — the link survives moving both. Frames group and clip a scene.
              </p>
            </section>}

            <VideoPicker videos={videos} canEdit={canEdit && !working} onAdd={(v) => add("note", `${v.code}\n${v.title}`)} />

            <section>
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink2">Board</h3>
              {canEdit && <>
                <button className="btn w-full" disabled={working || !!remote || saveState === "saving"} onClick={() => void flush()}>Save now · Ctrl+S</button>
                <button className="btn mt-1.5 w-full" onClick={downloadLocal}>Download local scene</button>
                {payload!.video && <>
                  <button className="btn mt-1.5 w-full" disabled={working || !!remote || saveState === "saving"} onClick={() => void seed()}>Re-seed frames from the beat sheet</button>
                  <button className="btn mt-1.5 w-full" disabled={working || !!remote || saveState === "saving"} onClick={() => void push("notes")}>Push outline → notes</button>
                  <button className="btn mt-1.5 w-full" disabled={working || !!remote || saveState === "saving"} onClick={() => void push("beats")}>Push outline → beat sheet</button>
                </>}
              </>}
              <p className="mt-2 text-[11.8px] leading-relaxed text-ink2">
                {canEdit ? "The scene is saved against its last acknowledged revision. Changes elsewhere pause autosave until you explicitly load the server scene." : "Client review is view-only. You can browse videos, pan, zoom and fit the board, but cannot edit its content."}
              </p>
            </section>
          </aside>
        )}

        <div ref={wrapRef} className="relative min-w-0 flex-1"
          onDropCapture={(e) => { if (!canEdit || working) { e.preventDefault(); e.stopPropagation(); } }}
          onDragOver={(e) => {
            if (!canEdit || working) { e.preventDefault(); e.dataTransfer.dropEffect = "none"; return; }
            if (e.dataTransfer.types.includes("application/x-studio-video")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }
          }}
          onDrop={(e) => {
            if (!canEdit || working) return;
            const code = e.dataTransfer.getData("application/x-studio-video");
            if (!code) return;
            e.preventDefault();
            const video = videos.find((v) => v.code === code);
            if (video) place(video, e.clientX, e.clientY);
          }}>
          <div className="excalidraw-wrap">
            <Excalidraw
              key={canvasVersion}
              excalidrawAPI={(canvas: any) => {
                if (ex.current !== canvas) { firstChange.current = true; needsFit.current = true; }
                ex.current = canvas;
              }}
              theme={theme}
              langCode="en"
              viewModeEnabled={!canEdit || working}
              UIOptions={{ canvasActions: { clearCanvas: canEdit && !working, loadScene: canEdit && !working, saveToActiveFile: false }, tools: { image: canEdit && !working } }}
              initialData={{
                elements: repairScene(board.elements || []),
                appState: { ...(board.appState || {}), viewModeEnabled: !canEdit || working },
                files: board.files || {},
                scrollToContent: true,
              }}
              onChange={(elements, appState, files) => {
                if (firstChange.current && !elements.length && board.elements?.length) return;
                if (needsFit.current && elements.length && ex.current) {
                  needsFit.current = false;
                  requestAnimationFrame(() => ex.current?.scrollToContent(elements, { fitToContent: true, animate: false }));
                }
                const signature = sceneSignature({ elements, appState: persistedState({ ...appState, viewModeEnabled: false }), files: preserveFiles(storedScene.current.files, files) });
                if (firstChange.current) { firstChange.current = false; lastScene.current = signature; return; }
                if (!editable.current || lastScene.current === signature) return;
                lastScene.current = signature;
                editVersion.current += 1;
                dirty.current = true;
                if (!conflict.current && !flight.current) setSaveState("dirty");
                scheduleSave();
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function VideoPicker({ videos, canEdit, onAdd }: { videos: VideoRow[]; canEdit: boolean; onAdd: (v: VideoRow) => void }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? videos.filter((v) => (v.code + v.title + (v.pillar || "") + (v.series || "")).toLowerCase().includes(s)) : videos;
    return list.slice(0, 60);
  }, [videos, q]);

  return (
    <section>
      <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink2">{canEdit ? "Videos — drag onto the canvas" : "Videos"}</h3>
      <input className="field" placeholder="Filter titles, ids, series…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="mt-2 grid gap-1.5">
        {shown.map((v) => (
          <div key={v._id} draggable={canEdit}
            onDragStart={(e) => { if (!canEdit) { e.preventDefault(); return; } e.dataTransfer.setData("application/x-studio-video", v.code); e.dataTransfer.effectAllowed = "copy"; }}
            className={cx("group flex items-start gap-2 rounded-xl border border-line bg-surface px-2.5 py-2 text-[12.6px] hover:shadow-sm", canEdit && "cursor-grab active:cursor-grabbing")}>
            <span className="min-w-0">
              <span className="block truncate font-semibold">{v.title}</span>
              <span className="text-ink2">{v.code} · {v.date?.slice(5)} · {v.status}</span>
            </span>
            {canEdit && <button className="ml-auto shrink-0 rounded bg-surface-muted px-1.5 text-[11px] opacity-0 group-hover:opacity-100" onClick={() => onAdd(v)}>add</button>}
          </div>
        ))}
        {!shown.length && <p className="text-[12px] text-ink2">Nothing matches “{q}”.</p>}
      </div>
    </section>
  );
}

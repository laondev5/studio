/**
 * Builds Excalidraw elements from studio records. The scene is plain JSON, so boards can be
 * generated server-side from a video's beat sheet and then hand-edited on the canvas.
 * Excalidraw's restore() fills in anything we leave out.
 */
export type El = Record<string, unknown>;

let counter = 0;
const uid = () => `s${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const base = (x: number, y: number, width: number, height: number) => ({
  x, y, width, height, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
  fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100,
  groupIds: [], frameId: null, index: null, roundness: { type: 2 }, seed: Math.floor(Math.random() * 1e9),
  version: 1, versionNonce: Math.floor(Math.random() * 1e9), isDeleted: false, needElbow: false,
  updated: Date.now(), link: null, locked: false,
});

export function rect(x: number, y: number, w: number, h: number, opts: Partial<El> = {}): El {
  return { id: uid(), type: "rectangle", ...base(x, y, w, h), roundness: { type: 3 }, ...opts };
}

function wrapText(value: string, width: number, fontSize: number): string {
  const limit = Math.max(1, Math.floor(width / (fontSize * 0.62)));
  return value.split("\n").map((paragraph) => {
    const lines: string[] = [];
    let line = "";
    for (const word of paragraph.trim().split(/\s+/).filter(Boolean)) {
      if (line && line.length + word.length + 1 > limit) { lines.push(line); line = ""; }
      let remaining = word;
      while (remaining.length > limit) {
        lines.push(remaining.slice(0, limit));
        remaining = remaining.slice(limit);
      }
      line = line ? `${line} ${remaining}` : remaining;
    }
    lines.push(line);
    return lines.join("\n");
  }).join("\n");
}

export function text(x: number, y: number, value: string, opts: Partial<El> = {}): El {
  const fontSize = Number(opts.fontSize ?? 16);
  const lineHeight = Number(opts.lineHeight ?? 1.35);
  const display = opts.width ? wrapText(value, Number(opts.width), fontSize) : value;
  const lines = display.split("\n");
  return {
    id: uid(), type: "text", ...base(x, y, Math.max(40, ...lines.map((line) => line.length * fontSize * 0.62)), lines.length * fontSize * lineHeight),
    fontSize, fontFamily: 2, textAlign: "left", verticalAlign: "top", containerId: null,
    lineHeight, autoResize: true, ...opts, text: display, originalText: value,
  };
}

export function card(x: number, y: number, w: number, h: number, label: string, opts: Partial<El> = {}): [El, El] {
  const inner = text(x + 16, y + 16, label, {
    fontSize: 16, textAlign: "center", verticalAlign: "middle",
    autoResize: false, width: w - 32,
  });
  const box = rect(x, y, w, Math.max(h, Number(inner.height) + 32), opts);
  inner.containerId = box.id;
  inner.y = y + (Number(box.height) - Number(inner.height)) / 2;
  box.boundElements = [{ type: "text", id: inner.id }];
  return [box, inner];
}

export function repairScene<T extends El>(elements: T[]): T[] {
  const byId = new Map(elements.map((element) => [element.id, element]));
  return elements.map((element) => {
    if (element.isDeleted || element.type !== "text") return element;
    const box = byId.get(element.containerId);
    if (box && box.type === "rectangle" && !box.isDeleted && !box.angle) {
      const outside = Number(element.x) < Number(box.x) || Number(element.y) < Number(box.y)
        || Number(element.x) + Number(element.width) > Number(box.x) + Number(box.width)
        || Number(element.y) + Number(element.height) > Number(box.y) + Number(box.height);
      if (!outside) return element;
      const value = String(element.originalText || element.text || "");
      let fontSize = Number(element.fontSize || 16);
      let label = text(Number(box.x) + 16, Number(box.y) + 16, value, { fontSize, width: Number(box.width) - 32 });
      while (Number(label.height) > Number(box.height) - 24 && fontSize > 10) {
        fontSize--;
        label = text(Number(box.x) + 16, Number(box.y) + 16, value, { fontSize, width: Number(box.width) - 32 });
      }
      return {
        ...element, text: label.text, originalText: value, fontSize, fontFamily: 2,
        x: label.x, y: Number(box.y) + (Number(box.height) - Number(label.height)) / 2,
        width: label.width, height: label.height, lineHeight: label.lineHeight,
        autoResize: false, version: Number(element.version || 1) + 1, updated: Date.now(),
      };
    }
    if (element.containerId || Number(element.fontSize) !== 12) return element;
    const frame = elements.find((candidate) => candidate.type === "rectangle" && !candidate.isDeleted
      && Number(candidate.x) === Number(element.x)
      && Number(element.y) === Number(candidate.y) + Number(candidate.height) + 12);
    if (!frame || Number(element.width) <= Number(frame.width)) return element;
    const note = text(Number(element.x), Number(element.y), String(element.originalText || element.text || ""), {
      fontSize: 12, width: Number(frame.width), autoResize: false,
    });
    return { ...element, text: note.text, width: note.width, height: note.height, fontFamily: 2,
      lineHeight: note.lineHeight, autoResize: false, version: Number(element.version || 1) + 1, updated: Date.now() };
  });
}

export function arrow(from: El, to: El, opts: Partial<El> = {}): El {
  const fy = Number(from.y) + Number(from.height) / 2;
  const ty = Number(to.y) + Number(to.height) / 2;
  const forward = Number(to.x) >= Number(from.x);
  const sx = forward ? Number(from.x) + Number(from.width) + 8 : Number(from.x) - 8;
  const ex = forward ? Number(to.x) - 8 : Number(to.x) + Number(to.width) + 8;
  const a = {
    id: uid(), type: "arrow",
    ...base(sx, fy, Math.abs(ex - sx), Math.abs(ty - fy)),
    points: [[0, 0], [ex - sx, ty - fy]],
    lastCommittedPoint: null, startArrowhead: null, endArrowhead: "arrow",
    startBinding: { elementId: from.id, focus: 0, gap: 4 },
    endBinding: { elementId: to.id, focus: 0, gap: 4 },
    ...opts,
  };
  from.boundElements = [...((from.boundElements as El[]) || []), { type: "arrow", id: a.id }];
  to.boundElements = [...((to.boundElements as El[]) || []), { type: "arrow", id: a.id }];
  return a;
}

const CARD_W = 250, CARD_H = 170, GAP = 70;

/**
 * A storyboard for one video: the hook as a header, one frame per beat joined by arrows,
 * and the CTA as the last frame.
 */
export function storyboardScene(v: {
  code: string; title: string; hook?: string; duration?: number; format?: string;
  script?: { t: string; screen: string; motion?: string; audio?: string }[];
  cta?: string; accent?: string;
}): { elements: El[] } {
  const accent = v.accent || "#f47b20";
  const els: El[] = [];
  const header = text(60, 40, `${v.code} — ${v.title}`, { fontSize: 28 });
  const sub = text(60, 86, v.hook || "", { fontSize: 16, strokeColor: "#6e6e73" });
  const meta = text(60, 116, `${v.duration || "?"}s · ${v.format || ""} · beats below`, { fontSize: 13, strokeColor: "#9a9aa2" });
  els.push(header, sub, meta);

  const beats = v.script?.length
    ? v.script
    : [{ t: "0.0", screen: "Open", motion: "", audio: "" }, { t: "—", screen: "Build", motion: "", audio: "" }, { t: "end", screen: "CTA", motion: "", audio: "" }];

  const y0 = 190;
  const frames: El[] = [];
  beats.forEach((b, i) => {
    const x = 60 + i * (CARD_W + GAP);
    const [box, label] = card(x, y0, CARD_W, CARD_H, `${b.t}\n\n${b.screen}`, { backgroundColor: "#fff7ef", strokeColor: accent });
    els.push(box, label);
    frames.push(box);
    if (b.motion || b.audio) {
      els.push(text(x, y0 + Number(box.height) + 12, [b.motion, b.audio].filter(Boolean).join(" · "), {
        fontSize: 12, width: CARD_W, autoResize: false, strokeColor: "#6e6e73",
      }));
    }
    if (i > 0) els.push(arrow(frames[i - 1], box, { strokeColor: "#1e1e1e", strokeWidth: 2 }));
  });

  const ctaX = 60 + beats.length * (CARD_W + GAP);
  const [ctaBox, ctaLabel] = card(ctaX, y0, CARD_W, CARD_H, `CTA\n\n${v.cta || "Call or WhatsApp"}`, { backgroundColor: "#e9f7ef", strokeColor: "#1f9d55" });
  els.push(ctaBox, ctaLabel);
  els.push(arrow(frames[frames.length - 1], ctaBox));

  return { elements: els };
}

/** A planning board: pillars as columns with their videos as sticky notes. */
export function planningScene(brand: { name: string; accent?: string }, pillars: { id: string; name: string; color?: string | null }[], videos: { code: string; title: string; pillar?: string | null; date?: string | null; status?: string }[]): { elements: El[] } {
  const els: El[] = [text(60, 40, `${brand.name} — pillar board`, { fontSize: 28 })];
  const COL_W = 300, COL_GAP = 34;
  pillars.forEach((pl, i) => {
    const x = 60 + i * (COL_W + COL_GAP);
    const [head, label] = card(x, 110, COL_W, 46, pl.name, { backgroundColor: pl.color || "#e9e9ef", strokeColor: pl.color || "#1e1e1e" });
    els.push(head, label);
    const inPillar = videos.filter((v) => v.pillar === pl.id);
    let y = 176;
    inPillar.forEach((v) => {
      const [n, nl] = card(x + 6, y, COL_W - 12, 104, `${v.date?.slice(5) || ""}  ${v.code}\n${v.title}`, {
        backgroundColor: "#fff8e1", strokeColor: "#e0c46c", roundness: { type: 3 },
      });
      els.push(n, nl);
      y += Number(n.height) + 12;
    });
    if (!inPillar.length) els.push(text(x + 10, 186, "nothing here yet", { fontSize: 13, strokeColor: "#9a9aa2" }));
  });
  return { elements: els };
}

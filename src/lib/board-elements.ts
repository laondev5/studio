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

export function text(x: number, y: number, value: string, opts: Partial<El> = {}): El {
  return {
    id: uid(), type: "text", ...base(x, y, Math.max(40, value.length * 9), 25),
    text: value, originalText: value, fontSize: 16, fontFamily: 1, textAlign: "left",
    verticalAlign: "top", containerId: null, lineHeight: 1.25, autoResize: true, ...opts,
  };
}

/** A rectangle with a label bound inside it — the shape resizes with the text. */
export function card(x: number, y: number, w: number, h: number, label: string, opts: Partial<El> = {}): [El, El] {
  const box = rect(x, y, w, h, opts);
  const inner = text(x + w / 2, y + h / 2, label, {
    fontSize: 14, textAlign: "center", verticalAlign: "middle",
    containerId: box.id, autoResize: false, width: w - 24, height: h - 20,
  });
  box.boundElements = [{ type: "text", id: inner.id }];
  return [box, inner];
}

export function arrow(from: El, to: El, opts: Partial<El> = {}): El {
  const fx = Number(from.x) + Number(from.width) / 2, fy = Number(from.y) + Number(from.height) / 2;
  const tx = Number(to.x) + Number(to.width) / 2, ty = Number(to.y) + Number(to.height) / 2;
  const left = Number(from.x) + Number(from.width), right = Number(to.x);
  const sx = right >= left ? left : Number(to.x) + Number(to.width);
  const ex = right >= left ? right : Number(from.x);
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
      els.push(text(x, y0 + CARD_H + 12, [b.motion, b.audio].filter(Boolean).join(" · "), { fontSize: 12, strokeColor: "#6e6e73" }));
    }
    if (i > 0) els.push(arrow(frames[i - 1], box, { strokeColor: "#1e1e1e", strokeWidth: 2 }));
  });

  const ctaX = 60 + (beats.length + 1) * (CARD_W + GAP);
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
    inPillar.forEach((v, j) => {
      const [n, nl] = card(x + 6, 176 + j * 116, COL_W - 12, 104, `${v.date?.slice(5) || ""}  ${v.code}\n${v.title}`, {
        backgroundColor: "#fff8e1", strokeColor: "#e0c46c", roundness: { type: 3 },
      });
      els.push(n, nl);
    });
    if (!inPillar.length) els.push(text(x + 10, 186, "nothing here yet", { fontSize: 13, strokeColor: "#9a9aa2" }));
  });
  return { elements: els };
}

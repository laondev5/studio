// Run from studio: node --import tsx scripts/test-preview.mts
// Temporary browser-test preview only. No dotenv, real accounts, seed scripts or production DB.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { copyFile, cp, link, mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

const STUDIO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ORIGIN = "http://localhost:3107";
const PORT = 3107;
const DATABASE = `studio_preview_${randomBytes(8).toString("hex")}`;
const PASSWORD = "ThrowawayBrowserPreviewPassword";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");
const DATA_URL = `data:image/png;base64,${PNG.toString("base64")}`;
Object.assign(process.env, { NODE_ENV: "test", STUDIO_ORIGIN: ORIGIN, MONGODB_URI: "mongodb://127.0.0.1:1/preview_not_started" });

let temporaryApp: string | undefined;
let memory: MongoMemoryServer | undefined;
let child: ChildProcess | undefined;
let stopping = false;
let cleanupPromise: Promise<void> | undefined;
let ready = false;

async function ensurePortIsFree() {
  // Refuse a busy port. Never discover, signal, or terminate whoever owns it.
  const server = createServer();
  try {
    await new Promise<void>((accept, reject) => {
      server.once("error", reject);
      server.listen({ port: PORT, host: "127.0.0.1", exclusive: true }, accept);
    });
  } finally {
    if (server.listening) await new Promise<void>((accept, reject) => server.close(error => error ? reject(error) : accept()));
  }
}

async function mirrorDependencies(source: string, destination: string) {
  // Turbopack cannot follow a node_modules junction outside its configured root.
  // Hard-link existing dependency files instead: no install, no modified bytes,
  // and removing our temporary links cannot remove the originals.
  const directories = [{ source, destination }];
  for (let i = 0; i < directories.length; i++) {
    if (stopping) return;
    const directory = directories[i];
    await mkdir(directory.destination, { recursive: true });
    const entries = await readdir(directory.source, { withFileTypes: true });
    for (let start = 0; start < entries.length; start += 24) {
      await Promise.all(entries.slice(start, start + 24).map(async entry => {
        const from = join(directory.source, entry.name);
        const to = join(directory.destination, entry.name);
        const isDirectory = entry.isDirectory() || (entry.isSymbolicLink() && (await stat(from)).isDirectory());
        if (isDirectory) directories.push({ source: from, destination: to });
        else {
          try { await link(from, to); }
          catch (error) {
            if (!["EXDEV", "EPERM", "ENOTSUP"].includes((error as NodeJS.ErrnoException).code || "")) throw error;
            await copyFile(from, to);
          }
        }
      }));
    }
  }
}

async function terminateOwnChild() {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const owned = child;
  const exited = once(owned, "exit");
  if (process.platform === "win32") {
    // Next dev forks a worker. /T targets only this captured, still-live child tree.
    const killer = spawn("taskkill.exe", ["/PID", String(owned.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    try {
      const [code] = await once(killer, "exit");
      if (code !== 0 && owned.exitCode === null && owned.signalCode === null) owned.kill("SIGTERM");
    } catch { if (owned.exitCode === null && owned.signalCode === null) owned.kill("SIGTERM"); }
  } else {
    try { process.kill(-owned.pid!, "SIGTERM"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
  }
  const force = setTimeout(() => {
    if (owned.exitCode === null && owned.signalCode === null) {
      if (process.platform === "win32") owned.kill("SIGKILL");
      else { try { process.kill(-owned.pid!, "SIGKILL"); } catch { /* Already exited. */ } }
    }
  }, 5000);
  try { await exited; } finally { clearTimeout(force); }
}

function cleanup() {
  cleanupPromise ??= (async () => {
    stopping = true;
    try { await terminateOwnChild(); }
    finally {
      try { if (mongoose.connection.readyState !== 0) await mongoose.disconnect(); }
      finally {
        try { await memory?.stop(); }
        finally { if (temporaryApp) await rm(temporaryApp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
      }
    }
  })();
  return cleanupPromise;
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void cleanup().then(() => process.exit(0), () => { console.error("Preview cleanup failed."); process.exit(1); });
  });
}

async function main() {
  assert.equal(mongoose.connection.readyState, 0, "Do not reuse an existing DB connection");
  assert.ok(!(globalThis as { _mongo?: unknown })._mongo, "Do not reuse a cached application connection");
  await ensurePortIsFree();
  temporaryApp = await mkdtemp(join(tmpdir(), "studio-browser-preview-"));
  // Next otherwise reads .env.local and writes .next, AGENTS.md, and next-env.d.ts.
  // Only these known source/config inputs enter the disposable app; never copy .env*.
  for (const name of ["package.json", "package-lock.json", "tsconfig.json", "next.config.ts", "next-env.d.ts", "src", "public"]) {
    await cp(join(STUDIO, name), join(temporaryApp, name), { recursive: true });
  }
  console.log("Preparing an isolated temporary browser preview (no .env files are copied).");
  await mirrorDependencies(join(STUDIO, "node_modules"), join(temporaryApp, "node_modules"));
  if (stopping) return;
  memory = await MongoMemoryServer.create({ instance: { dbName: DATABASE, ip: "127.0.0.1" } });
  const uri = memory.getUri(DATABASE);
  process.env.MONGODB_URI = uri;
  const { Brand, Video, Board, Media, User } = await import("../src/lib/models");
  const { hashPassword } = await import("../src/lib/password");
  const { storyboardScene } = await import("../src/lib/board-elements");
  await mongoose.connect(uri);
  assert.equal(mongoose.connection.name, DATABASE);
  assert.equal(mongoose.connection.port, memory.instanceInfo!.port);
  assert.equal(mongoose.connection.host, "127.0.0.1");
  await Promise.all([Brand.init(), Video.init(), Board.init(), Media.init(), User.init()]);
  const brandDocs = await Brand.create([
    { slug: "preview-alpha", name: "Preview Alpha — editor assigned", kind: "internal", palette: { accent: "#2194FF" }, pillars: [{ id: "proof", name: "Proof", color: "#2194FF" }], setup: [{ id: "rights", label: "Fixture image rights", done: true }] },
    { slug: "preview-beta", name: "Preview Beta — reviewer assigned", kind: "internal", palette: { accent: "#2194FF" }, pillars: [{ id: "proof", name: "Proof", color: "#2194FF" }], setup: [{ id: "rights", label: "Fixture image rights", done: true }] },
    { slug: "preview-hidden", name: "Preview Hidden — owner only", kind: "internal", palette: { accent: "#2194FF" }, pillars: [{ id: "proof", name: "Proof", color: "#2194FF" }] },
  ]);
  const passwordHash = await hashPassword(PASSWORD);
  const userDocs = await User.create([
    { email: "owner@preview.invalid", name: "Preview Owner", role: "owner", brands: [], passwordHash },
    { email: "editor@preview.invalid", name: "Preview Editor", role: "editor", brands: [brandDocs[0]._id], passwordHash },
    { email: "reviewer@preview.invalid", name: "Preview Client Reviewer", role: "client-review", brands: [brandDocs[1]._id], passwordHash },
  ]);
  const boardLinks: string[] = [];
  for (let i = 0; i < brandDocs.length; i++) {
    const brand = brandDocs[i];
    const video = await Video.create({
      brand: brand._id, code: `PREVIEW-${i + 1}`, title: `${brand.name}: sample storyboard`, month: "2027-01", date: "2027-01-05", day: "Tuesday", time: "19:30", pillar: "proof", format: "motion", duration: 15, status: "briefed",
      hook: "A throwaway storyboard for browser checks", caption: "Fixture content only. Nothing is published.", notes: "Use this board to test saves, read-only roles, and conflict banners.",
      script: [{ t: "0–3", screen: "Open with the fixture hook", motion: "Fade in", audio: "None" }, { t: "3–10", screen: "Show the fixture raster and connect these cards", motion: "Slide", audio: "None" }, { t: "10–15", screen: "Review and save the board", motion: "Settle", audio: "None" }],
    });
    const media = await Media.create({ brand: brand._id, name: "Throwaway raster.png", mime: "image/png", data: PNG, size: PNG.length, rights: "Self-contained 1-pixel throwaway preview raster; not client media", createdBy: userDocs[0]._id });
    const scene = storyboardScene({ code: video.code, title: video.title, hook: video.hook || "", duration: 15, format: "motion", accent: "#2194FF", script: video.script.map(beat => ({ t: beat.t || "", screen: beat.screen || "", motion: beat.motion || "", audio: beat.audio || "" })) });
    scene.elements.push({ id: `preview-raster-${i}`, type: "image", x: 60, y: 500, width: 160, height: 160, angle: 0, strokeColor: "transparent", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, index: null, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: Date.now(), link: null, locked: false, fileId: `raster-${i}`, status: "saved", scale: [1, 1], crop: null });
    const board = await Board.create({ brand: brand._id, video: video._id, name: `Fixture storyboard ${i + 1}`, kind: "storyboard", elements: scene.elements, appState: { theme: "light" }, files: { [`raster-${i}`]: { id: `raster-${i}`, dataURL: DATA_URL, mimeType: "image/png", created: Date.now(), lastRetrieved: Date.now() } }, updatedBy: userDocs[0].email });
    await Video.updateOne({ _id: video._id }, { $set: { board: board._id, assets: [`${ORIGIN}/api/media/${media._id}`] } });
    boardLinks.push(`${ORIGIN}/b/${brand.slug}/board/${board._id}`);
  }
  // The parent no longer needs DB access; only our child is given the memory URI.
  await mongoose.disconnect();
  if (stopping) return;
  child = spawn(process.execPath, [join(STUDIO, "node_modules", "next", "dist", "bin", "next"), "dev", temporaryApp, "--port", String(PORT), "--hostname", "127.0.0.1"], {
    cwd: temporaryApp,
    env: { ...process.env, NODE_ENV: "development", MONGODB_URI: uri, STUDIO_ORIGIN: ORIGIN, PORT: String(PORT), NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true,
  });
  // Announce once Next is actually ready; do not print any environment variables or URI.
  let output = "";
  child.stdout!.on("data", (chunk: Buffer) => {
    process.stdout.write(chunk);
    output = (output + chunk.toString()).slice(-8000);
    if (!ready && /Ready in/i.test(output)) {
      ready = true;
      console.log(`\nIsolated browser preview: ${ORIGIN}/signin`);
      for (const user of userDocs) console.log(`${user.role}: ${user.email} / ${PASSWORD}`);
      for (const link of boardLinks) console.log(`Fixture board: ${link}`);
      console.log("Owner sees all brands; editor has Alpha; client reviewer has Beta (read-only). Ctrl+C stops only this preview and removes its temporary app/database.");
    }
  });
  child.stderr!.on("data", (chunk: Buffer) => process.stderr.write(chunk));
  // Await the child for the whole browser session; no timeout shuts it down mid-test.
  const [code, signal] = await once(child, "exit");
  if (!stopping) {
    if (!ready || code !== 0) { console.error(`Preview server exited${signal ? ` (${signal})` : ""}.`); process.exitCode = 1; }
    await cleanup();
  }
}

try { await main(); }
catch (error) {
  // Avoid dumping inherited configuration or connection strings in startup errors.
  const code = (error as NodeJS.ErrnoException)?.code;
  console.error(code === "EADDRINUSE" ? "Port 3107 is busy; no existing process was stopped." : `Preview startup failed (${error instanceof Error ? error.name : "unknown error"}${code ? `: ${code}` : ""}). Check the installed tsx/MongoMemoryServer/Next dependencies.`);
  process.exitCode = 1;
  await cleanup();
}

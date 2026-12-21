#!/usr/bin/env node
/**
 * Imports a brand's content plan into the studio's MongoDB through the running app, so the
 * mapping stays in one place (src/app/api/brands/[slug]/import/route.ts).
 *
 *   node scripts/seed.mjs                      # trinity-concept
 *   node scripts/seed.mjs --calendar ../projects/trinity-concept/content/calendar.json
 *   node scripts/seed.mjs --port 3000
 *
 * Upserts by video code, so running it twice never wipes publish progress.
 */
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const file = resolve(here, flag("calendar", "../../projects/trinity-concept/content/calendar.json"));
const port = flag("port", process.env.STUDIO_PORT || "3000");
if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  console.error("STUDIO_PORT/--port must be an integer from 1 to 65535.");
  process.exit(1);
}
const url = `http://localhost:${port}`;
const session = process.env.STUDIO_SESSION_TOKEN;
const csrf = process.env.STUDIO_CSRF_TOKEN;
if (!session || !csrf) {
  console.error("Sign in to Studio as an owner, then set STUDIO_SESSION_TOKEN and STUDIO_CSRF_TOKEN from that session before importing. Never share or commit the tokens.");
  process.exit(1);
}
if (!/^[A-Za-z0-9._~-]+$/.test(session) || !/^[A-Za-z0-9._~-]+$/.test(csrf) || session.length > 4096 || csrf.length > 4096) {
  console.error("Invalid Studio session credentials; sign in again and use the session and CSRF tokens.");
  process.exit(1);
}

let cal;
try {
  if (statSync(file).size > 4_200_000) throw new Error("calendar exceeds the Studio request limit (4200000 bytes)");
  cal = JSON.parse(readFileSync(file, "utf8"));
}
catch (e) { console.error(`Cannot read ${file}\n  ${e.message}`); process.exit(1) }

if (!cal || typeof cal !== "object" || Array.isArray(cal) || !Array.isArray(cal.videos) || !cal.videos.length || cal.videos.length > 1000) {
  console.error("The calendar must be an object with 1 to 1000 videos.");
  process.exit(1);
}
const slug = cal.slug || file.split(/[\\/]/).slice(-2, -1)[0] || "brand";
if (typeof slug !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 48) {
  console.error("The calendar has an invalid brand slug.");
  process.exit(1);
}
const payload = JSON.stringify(cal);
if (Buffer.byteLength(payload, "utf8") > 4_200_000) {
  console.error("The calendar exceeds the Studio request limit (4200000 bytes).");
  process.exit(1);
}
console.log(`\nStudio import · ${cal.client || slug}\n  ${cal.videos.length} videos · ${cal.months?.length || 0} months · ${cal.setup?.length || 0} pre-flight items`);

let res;
try {
  res = await fetch(`${url}/api/brands/${slug}/import`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: url,
      cookie: `studio_session=${session}`,
      "x-csrf-token": csrf,
    },
    redirect: "error",
    body: payload,
    signal: AbortSignal.timeout(180000),
  });
} catch (e) {
  console.error(`\nCannot reach the studio at ${url}\n  ${e.message}\n`);
  console.error("Start it in another terminal, with the tunnel up:\n");
  console.error("  ssh -N -L 27017:127.0.0.1:27017 <user>@<vps>");
  console.error("  cd studio && npm run dev\n");
  process.exit(1);
}

const body = await res.json().catch(() => ({}));
if (!res.ok) { console.error(`\n${res.status} ${body.error || res.statusText}\n`); process.exit(1) }

console.log(`\n  ${body.created} created · ${body.updated} updated · ${body.total} total for “${body.brand}”`);
console.log(`  Open ${url}/b/${slug}\n`);

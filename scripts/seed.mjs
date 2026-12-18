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
import { readFileSync } from "node:fs";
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
const url = `http://127.0.0.1:${port}`;

let cal;
try { cal = JSON.parse(readFileSync(file, "utf8")) }
catch (e) { console.error(`Cannot read ${file}\n  ${e.message}`); process.exit(1) }

const slug = cal.slug || file.split(/[\\/]/).slice(-2, -1)[0] || "brand";
console.log(`\nStudio import · ${cal.client || slug}\n  ${cal.videos.length} videos · ${cal.months?.length || 0} months · ${cal.setup?.length || 0} pre-flight items`);

let res;
try {
  res = await fetch(`${url}/api/brands/${slug}/import`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-actor": "seed" },
    body: JSON.stringify(cal),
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

console.log(`\n  ✓ ${body.created} created · ${body.updated} updated · ${body.total} total for “${body.brand}”`);
console.log(`  Open ${url}/b/${slug}\n`);

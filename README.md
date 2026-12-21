# Studio — multi-brand content planner with a FigJam-style canvas

A Next.js 16 + MongoDB app that holds every brand you work with: the 12-month calendar, the
pipeline of 8 videos a month, the beat sheets, and an infinite Excalidraw canvas for storyboards
and planning walls. You and the agent both drive the same records, so a board you sketch is the
board the agent reads, and frames the agent adds show up in your browser behind a banner.

Motion graphics only until 2027-12-31, per `projects/trinity-concept/content/calendar.json`.

---

## 1. MongoDB lives on the VPS

The connection string uses `127.0.0.1`, which on the VPS means the VPS itself. Your laptop can
only reach it through a tunnel. Do this once per working session, in its own terminal:

```bash
ssh -N -L 27017:127.0.0.1:27017 <user>@<vps-host>
```

`-N` means "no shell, just forward". Leave the window open; closing it kills the app's database
access and every route returns 503 with this hint.

For a directly reachable MongoDB server, set its connection URI in `.env.local` instead. No tunnel
is needed for that configuration. Restrict database access with a firewall or VPN; serve Studio over HTTPS in production.

### Create the database user (VPS side, once)

`mongosh` on the VPS, as a user with `userAdminAnyDatabase`:

```js
use admin
db.createUser({
  user: "myapp",
  pwd: "CHANGE_ME",
  roles: [{ role: "readWrite", db: "myapp" }],
})
```

Replace `CHANGE_ME` with a unique password and store the real URI only in `.env.local`. Use a
least-privilege database user and rotate any password previously shared in chat or documentation.

Verify from the VPS (or from your laptop with the tunnel up):

```bash
mongosh "mongodb://myapp:CHANGE_ME@127.0.0.1:27017/myapp?replicaSet=rs0&directConnection=true&authSource=admin" --eval 'db.runCommand({ping:1})'
```

Expected: `{ ok: 1 }`. If instead you get `Authentication failed`, the user was created in the
wrong database — re-run inside `use admin`. If you get `no such host`/timeout, the tunnel is down
or `mongod` is not bound to `127.0.0.1`.

### Only if the VPS has no MongoDB yet

```yaml
# /etc/mongod.conf additions
net:
  bindIp: 127.0.0.1          # never 0.0.0.0 — tunnel, don't expose
  port: 27017
replication:
  replSet: rs0
security:
  authorization: enabled      # requires a keyFile once replSet is on
```

```js
// mongosh on the VPS, first time only
rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "127.0.0.1:27017" }] })
```

A single-member replica set needs `keyFile` for `authorization: enabled`; on a fresh box that is a
five-minute detour, not a blocker. `directConnection=true` is optional once `rs0` is up.

---

## 2. Environment

| Variable | Where | What |
|---|---|---|
| `MONGODB_URI` | `studio/.env.local` | `mongodb://myapp:<pw>@127.0.0.1:27017/myapp?replicaSet=rs0&directConnection=true&authSource=admin` |
| `STUDIO_ORIGIN` | local or deployment environment | Exact browser origin, e.g. `http://localhost:3000` locally or the HTTPS origin in production. |

`.env.local` is git-ignored. `.env.example` is the tracked, secret-free copy.

## 3. Run it

From a clone of this repository, create `.env.local` using `.env.example`, then run:

```bash
npm install
npm run owner -- "owner@example.com" "Owner name"
npm run dev
```

Run the owner command once against your intended database; it prompts for a password without displaying it. Then sign in at <http://localhost:3000/signin>. Owners manage accounts and all brands, editors can modify their assigned brands, and client reviewers can view their assigned brands and review campaigns without editing content.

For a preview with sample data and no connection to your live database, run `npm run test:preview` and open the local URL it prints.

The client calendar stays in the video workspace rather than this application repository. To
import a plan from a standalone clone while the dev server is running. Use a signed-in owner session; set `STUDIO_SESSION_TOKEN` and `STUDIO_CSRF_TOKEN` in your local shell and never share or commit them:

```bash
npm run seed -- --calendar "/absolute/path/to/calendar.json"
```

Inside the original video workspace, the root commands remain `npm run app` and `npm run seed`.
The seed defaults to `projects/trinity-concept/content/calendar.json` in that workspace and upserts
by video code, preserving existing video status and output.

Other commands, run from this repository's root (the workspace's `studio/` folder):

| Command | Does |
|---|---|
| `npm run dev` | dev server (Turbopack) |
| `npm run build` | production build |
| `npm start` | serve the build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run seed` | `scripts/seed.mjs` |

Adding a brand: the landing page's form posts to `/api/brands`, or import a whole plan with
`POST /api/brands/<slug>/import` using a `calendar.json` from
`projects/<slug>/content/build-calendar.mjs`.

## 4. The canvas

`/b/<slug>/board/<id>` is an authenticated Excalidraw scene. For a separate workspace with research evidence, creative, experiments and revision-specific reviews, choose **Ads research** on a brand dashboard.

- **Drag and drop**: videos in the left panel drag straight onto the canvas and become a card
  labelled with their date, code and title. Drop photos or screenshots anywhere; they persist in
  the board document.
- **Write**: double-click any shape, or use the Text button. Sticky, Panel and Text buttons drop
  blocks at the centre of the viewport.
- **Connect**: pick the arrow tool and drag from one card's edge to another. The binding survives
  moving both — FigJam/FigJAM-style. Frames group and clip a scene.
- **Autosave**: 900 ms after the last change, or `Ctrl/Cmd+S`. Saves require the current revision and the header confirms when the server acknowledges them.
- **Agent edits never silently overwrite you**: the canvas polls `/api/boards/<id>/meta` every 12 s.
  If the scene changed elsewhere you get a banner — *Load theirs* or *Keep mine*.

**Push outline → notes** writes the board's cards back into the linked video's notes, tagged with
the date so re-pushing replaces rather than stacks. **Push outline → beat sheet** fills
`video.script` from the cards (it refuses if a sheet already exists, unless you force it), and moves
`planned → briefed`.

## 5. What the agent can do

The REST API requires an authenticated Studio session. Mutations also require the session's `x-csrf-token`, exact `Origin` and applicable role. Audit records use the server-verified identity.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/brands` | every brand with video and posted counts |
| POST | `/api/brands` | create a brand |
| GET/PATCH | `/api/brands/[slug]` | full brand + videos + boards / edit fields |
| GET/POST | `/api/brands/[slug]/videos` | list (optional `?month=`) / create |
| PATCH/DELETE | `/api/videos/[id]` | status, title, hook, caption, notes, composition, output |
| GET/POST | `/api/brands/[slug]/setup` | pre-flight checklist |
| GET | `/api/brands/[slug]/export?month=` | CSV |
| POST | `/api/brands/[slug]/import` | seed a whole `calendar.json` |
| GET/POST | `/api/brands/[slug]/boards` | list / create boards |
| GET/PUT/PATCH/DELETE | `/api/boards/[id]` | read, save with revision, edit metadata or delete if unlinked |
| POST | `/api/boards/[id]/seed` | build a scene from a beat sheet, or a pillar wall |
| POST | `/api/boards/[id]/push` | board → video notes / beat sheet |
| GET | `/api/brands/[slug]/activity` | who changed what |

Use the `studio_session` cookie for authenticated requests. For a scene update, include the board's last `updatedAt` as `expectedAt`; a `409` means the caller must reconcile with the current revision before saving.

## 6. Rules that still apply here

Nothing in this app publishes. It plans, it does not post — the owner sends every message and
approves every video. Brand guardrails travel with the record (see the **Research** tab and
`brand.rules`): no AI-generated imagery of people, products or premises; no invented quantities,
clients, prices or testimonials; Trinity's retired number `0812 562 2161` never appears; churches
and businesses visible in their work are named only with written permission, otherwise initials.

## 7. Layout

```
studio/
  next.config.ts          mongoose external, tailwind loader, 10mb body limit
  src/lib/db.ts           one cached connection per process
  src/lib/models.ts       Brand, Video, Board, Activity
  src/lib/board-elements.ts  scene builders (frames, arrows, pillar walls)
  src/lib/client.ts       authenticated fetch, polling hook
  src/app/page.tsx        brand list
  src/app/b/[slug]/       dashboard (Pipeline, Calendar, Months, Formats, Boards, Research)
  src/app/b/[slug]/board/[id]/  Excalidraw canvas
  src/app/api/**          the REST surface above
  scripts/seed.mjs        imports projects/<slug>/content/calendar.json
```

Source of truth for a plan stays in the repo: regenerate it with
`node projects/trinity-concept/content/build-calendar.mjs`, then `npm run seed`. The database holds
progress (status, notes, renders, boards), not the plan.

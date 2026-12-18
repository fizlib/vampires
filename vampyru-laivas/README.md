# Vampyrų laivas (the ship edition)

The same rules and roles as the original Vampires game, set aboard sailing ships. The UI is in Lithuanian only.

- **Several voyages at once.** Every hosted game ("voyage") has its own 4-letter code, and many can run on one server at the same time.
- **Several ships per voyage.** In the harbour (lobby) the host splits the class into ships. Each ship is a separate game with its own phases and timers.
- **Host console** (`/vedejas`) for a projector:
  - Shows a QR code and the join code.
  - Lets the host drag players between ships, or click a name to move, rename or remove them.
  - Sets the number of ships, splits the class by crew size, shuffles crews, and sets the timers, roles and rules.
  - During the game it shows every ship side by side as an animated scene, with crew names on deck. Day, dusk and night follow each ship's phase, and anyone voted out falls overboard.
  - Has per-ship controls: pause, +30 s, skip, kill/revive, change role, and view roles (host only).
- **Players** open the link or QR code (`/KODAS`) and type their name.
  - In the harbour they see which ship they are on.
  - In the game their private things (role, actions, secret chats, notes) stay covered until they tap to reveal them.
  - If the connection drops, they reconnect automatically.

## Run locally

```bash
# terminal 1 – game server (shared with the original game)
cd server && npm install && npm start            # http://localhost:3001

# terminal 2 – this client
cd vampyru-laivas && npm install && npm run dev     # http://localhost:5173
```

The Vite dev server proxies `/socket.io` and `/ship-admin` to `localhost:3001`.

- Host: http://localhost:5173/vedejas
- Admin: http://localhost:5173/admin
- Players: http://localhost:5173 (other devices on the same network can use the "Network" URL Vite prints)
- Each ship in the host lobby has a "+1" button. It adds a simple bot sailor that makes random legal moves, which is handy for trying the game alone.

## Deploy

- **Backend:** no separate deployment. The ship edition lives in the same Node server as the original game, in its own Socket.IO namespace `/ship` (`server/ship/`). Redeploying the server (Northflank, `server/Dockerfile`) is enough.
- **Frontend:** a new Vercel project (a different URL from the original game):
  - Root directory: `vampyru-laivas`
  - Framework preset: Vite (build `npm run build`, output `dist`)
  - Environment variable: `VITE_SERVER_URL=https://<your-backend-host>`. This is the same backend URL the original client uses.
  - `vercel.json` already rewrites all paths to `index.html`, so `/vedejas` and `/KODAS` links work.

## Admin panel (`/admin`)

Saved games and visit counts, for the teacher only.

- **Login** uses the same account as protus.lt/admin. The server checks the e-mail and password against the protus Supabase project and only lets in accounts with the `admin` role. After that the panel uses its own session for 7 days.
- **Overview:** what is happening right now; today's visitors, page views, games and players; a chart and a table per day (7, 30 or 90 days).
- **Games:** every ship game, newest first, grouped by day, with search by player name or join code. Open one to see the crew (roles at the start and the end, who won, how each player left the game) and the whole game night by night: what everyone chose at night, every vote, the vampire and jail chats, each player's private messages, and what the host did. The raw record can be downloaded as JSON.
- Visitors are counted once per browser per day (a random id in `localStorage`, stored hashed). Players are counted once per day. Days are in Lithuanian time.

Where the logs are kept:

- **Production:** a Postgres database, set with `SHIP_DATABASE_URL`. We use the protus Supabase project (free plan). The logs live in their own schema `vampires`, owned by a separate login `vampires_app` that has no rights on any protus table, and the schema is not exposed through the Supabase API. Create the login and schema once with [`server/ship/supabase-setup.sql`](../server/ship/supabase-setup.sql); the server makes its tables itself. Connect through the Supabase pooler (session mode, port 5432, user `vampires_app.<project-ref>`): the direct address needs IPv6, which Northflank lacks.
- **Local development:** without `SHIP_DATABASE_URL`, JSON files in `SHIP_DATA_DIR`, by default `server/data/ship` (not in git). Don't point a local server at the production database, or test games show up in the stats.

Server environment:

| Variable | What |
|---|---|
| `ADMIN_SUPABASE_URL` | protus `NEXT_PUBLIC_SUPABASE_URL` |
| `ADMIN_SUPABASE_KEY` | protus `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (public key, not the secret one) |
| `SHIP_DATABASE_URL` | `postgresql://vampires_app.<project-ref>:<password>@<pooler-host>:5432/postgres`. Secret. Without it, files are used |
| `SHIP_DATA_DIR` | only without a database: where the JSON files go |
| `SHIP_TIMEZONE` | optional, default `Europe/Vilnius` |
| `ADMIN_SESSION_SECRET` | optional; otherwise a key is made once and kept in the database (or `SHIP_DATA_DIR/secret`) |

## Server tests

```bash
cd server && npm test
```

There are unit tests for every rule (bites, heals, jail/execute and guilt, framing, lookout, votes, win conditions, pause/skip, and that no view leaks roles). There are also socket tests that run three voyages with 1–3 ships each at the same time. They check isolation, moving players, reconnecting with a token, host-only operations, and a full game.

## Structure

```
server/ship/
  roles.js    role list + team composition (auto per crew size, or custom counts)
  engine.js   ShipGame – one ship's game: phases, timers, rules, per-player views
  voyage.js   Voyage – one hosted session: players, ships, settings, broadcasting
  bots.js     simple random test sailors (no AI)
  index.js    Socket.IO namespace /ship, voyage registry, cleanup of idle voyages
  store.js    saved game logs + daily counts: shared logic, JSON files (local)
  store-pg.js the same in Postgres (production, SHIP_DATABASE_URL)
  supabase-setup.sql  one-time setup of the database login and schema
  admin.js    admin HTTP API (/ship-admin), login via the protus Supabase account
vampyru-laivas/src/
  host/       host console (harbour + fleet)
  player/     player screens
  scene/      animated 1-bit dithered ship scene
  roles/      role emblems (SVG)
  admin/      admin panel (/admin)
  lt.js       all Lithuanian text
```

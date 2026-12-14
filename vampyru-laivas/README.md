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

The Vite dev server proxies `/socket.io` to `localhost:3001`.

- Host: http://localhost:5173/vedejas
- Players: http://localhost:5173 (other devices on the same network can use the "Network" URL Vite prints)
- Add `?dev=1` to the host URL once to get "+ testinis" buttons. They add simple random test sailors, which is handy for trying the game alone. `?dev=0` turns them off again.

## Deploy

- **Backend:** no separate deployment. The ship edition lives in the same Node server as the original game, in its own Socket.IO namespace `/ship` (`server/ship/`). Redeploying the server (Northflank, `server/Dockerfile`) is enough.
- **Frontend:** a new Vercel project (a different URL from the original game):
  - Root directory: `vampyru-laivas`
  - Framework preset: Vite (build `npm run build`, output `dist`)
  - Environment variable: `VITE_SERVER_URL=https://<your-backend-host>`. This is the same backend URL the original client uses.
  - `vercel.json` already rewrites all paths to `index.html`, so `/vedejas` and `/KODAS` links work.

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
vampyru-laivas/src/
  host/       host console (harbour + fleet)
  player/     player screens
  scene/      animated 1-bit dithered ship scene
  roles/      role emblems (SVG)
  lt.js       all Lithuanian text
```

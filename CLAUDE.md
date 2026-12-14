# Vampires – two editions in one repo

This repo holds two separate versions of the same classroom game. Unless the user explicitly says otherwise, **all work is on the ship edition, "Vampyrų laivas"**.

## Ship edition (work here)

| Folder | What it is | Live |
|---|---|---|
| `vampyru-laivas/` | Website (Vite + React, Lithuanian UI only) | https://vampyru-laivas.vercel.app (host: `/vedejas`) – Vercel project `vampyru-laivas`, root dir `vampyru-laivas`, deploys on push to `main` |
| `server/ship/` | Game logic on the shared backend (Socket.IO namespace `/ship`) | Northflank backend, redeploys on push to `main` |

See `vampyru-laivas/README.md` for features, structure and how to run it locally.

## Do NOT touch (original edition)

- `client/` – the original game's website (vampiresgame.vercel.app). Don't edit, don't run `npm install` there.
- Everything in `server/` **outside** `server/ship/`: `index.js`, `ai.js`, `stt.js`, `tts.js`, `deepgram-stt.js`, `elevenlabs-tts.js`, `game-logger.js`, `npc-system-prompt.js`, `Dockerfile`, `.dockerignore`, `.env`.
  - The only link between the two editions is one line in `server/index.js`: `require('./ship').attach(io);`. Leave it as it is.
  - `server/package.json` / `package-lock.json` are shared by both editions. Change them only when the ship edition truly needs a new dependency, and say so to the user.
- `server/node_modules/` is tracked in git by mistake. Never commit changes to it (e.g. `server/node_modules/.package-lock.json` after an install).
- `server/.env` holds API keys for the original edition. Never print or commit it.

## Rules for the ship edition

- UI text is **Lithuanian only**, kept in `vampyru-laivas/src/lt.js`. No language switch.
- **No AI / LLM features** (no Gemini or similar). Test sailors in `server/ship/bots.js` are simple random players.
- The game rules and the 8 roles are the same as the original game. Don't change rules unless asked.
- Several voyages (each with several ships) run at the same time on one server: keep every piece of state per voyage/ship, never global.
- The server must never send a player information they shouldn't see (other players' roles, vampire chat, etc.). Views are built in `server/ship/engine.js` (`playerView`, `hostView`).

## Checks before committing

```bash
cd server && npm test                         # rule + concurrent socket tests
cd vampyru-laivas && npm run build            # website must build
```

Local preview: `.claude/launch.json` has `game-server` (port 3001) and `vampyru-laivas` (port 5180).

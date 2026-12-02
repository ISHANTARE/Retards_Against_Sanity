# Deploying the Playtest Build (free)

Two free services:
- **Render** runs the game server.
- **Vercel** serves the website.

You do steps 1–3 once. After that, every push to `main` redeploys both automatically.

> **Free-tier reality:** the server sleeps after 15 minutes with nobody playing, and the first visitor waits about a minute while it wakes (the home page shows the "waking up the hamster" message). Every restart or deploy ends any games in progress; players see a message explaining that.

---

## 1. Game server on Render

1. Sign in at <https://render.com> with your GitHub account.
2. **New → Blueprint**, then choose this repository. Render reads `render.yaml` and proposes a free web service called `ras-game-server`.
3. When it asks for **`CLIENT_URL`**, enter a placeholder for now, such as `https://example.com`. You'll set the real Vercel address in step 3.
4. Click **Apply**. The first build takes a few minutes.
5. Open the service's URL with `/health` on the end, e.g. `https://ras-game-server.onrender.com/health`. You should see `{"status":"ok",…}`.
   **Copy the service's base URL.** You need it next.

## 2. Website on Vercel

1. Sign in at <https://vercel.com> with your GitHub account.
2. **Add New → Project**, then import this repository.
3. Set **Root Directory** to `client`. Vercel detects Next.js; `client/vercel.json` already handles installing and building the whole workspace.
4. Under **Environment Variables**, add
   `NEXT_PUBLIC_WS_URL` = your Render URL from step 1 (no trailing slash).
5. Click **Deploy**. Copy the production address, e.g. `https://retards-against-sanity.vercel.app`.

## 3. Connect them

1. In Render: **ras-game-server → Environment**, then set `CLIENT_URL` to your Vercel address.
   To also allow Vercel preview deployments, add their addresses separated by commas.
2. Save. Render restarts the server with the new setting.
3. Open your Vercel site. The footer should say **"Game server is up."** Create a room and invite two friends.

---

## Checklist after deploying
- [ ] `/health` on the Render URL returns `status: ok`
- [ ] The Vercel home page shows "Game server is up."
- [ ] Three phones can create, join and finish a game
- [ ] After 15+ idle minutes, the home page shows the hamster message, then recovers on its own
- [ ] `POST /api/decks` on the Render URL returns **503** (deck editing stays off until accounts exist; see ROADMAP M2)

## Settings reference

| Where | Variable | Value |
| :--- | :--- | :--- |
| Render | `CLIENT_URL` | Your Vercel address(es), comma-separated |
| Render | `DATABASE_URL` | `file:./prod.db` (set by `render.yaml`; it's rebuilt on every boot) |
| Render | `NODE_ENV` | `production` (set by `render.yaml`) |
| Render | `CLIENT_IP_HEADER` | `true-client-ip` (set by `render.yaml`). Render sits behind Cloudflare, which puts the visitor's real IP in this header; the per-IP limits need it. |
| Render | `ROOMS_PER_IP_PER_10_MIN` | Optional. Defaults to 15 |
| Render | `CONNECTIONS_PER_IP` | Optional. Defaults to 60; raise it for a big event on one Wi-Fi network |
| Vercel | `NEXT_PUBLIC_WS_URL` | Your Render address |

> **The live `ras-game-server` was created directly, not from the blueprint**, so changes to `render.yaml` don't reach it by themselves. Add `CLIENT_IP_HEADER` = `true-client-ip` by hand under **Environment**. Without it, every player looks like the same Cloudflare address, and the per-IP limits would lump strangers together.

## Why the database is rebuilt on every boot
Render's free disk is wiped whenever the server restarts. That's fine for now: the database only holds the official decks, which the server recreates on boot (`ensureOfficialDecks`), and custom deck editing is off in production. ROADMAP M2 moves to Postgres on Neon before anything players create needs to be kept.

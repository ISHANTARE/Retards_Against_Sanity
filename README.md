# Retards Against Sanity

A free, web-based revival of Cards Against Humanity with opt-in chaos: power-ups, event cards, spice mods and game modes on top of a pure vanilla core.

- Game design: [docs/GAME_DESIGN_DOCUMENT.md](docs/GAME_DESIGN_DOCUMENT.md)
- Real-time protocol: [docs/WEBSOCKET_PROTOCOL.md](docs/WEBSOCKET_PROTOCOL.md)
- What's left to build, in order: [docs/ROADMAP.md](docs/ROADMAP.md)
- Putting it online (Render + Vercel, free): [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
- Review history, house rules and known issues: [docs/REVIEW_NOTES.md](docs/REVIEW_NOTES.md)

## Layout

| Folder | What it is |
| :--- | :--- |
| `shared/` | Types, constants and Zod validation schemas used by both server and client |
| `server/` | Authoritative game server: Express + Socket.io, Prisma (SQLite locally) |
| `client/` | Next.js 16 frontend |

## First-time setup

Requires Node 22+.

```bash
npm install
```

```bash
cp server/.env.example server/.env
```

```bash
npm run db:setup
```

`db:setup` creates `server/prisma/dev.db` and seeds the 52 official decks. The database file is not committed. Rerun it any time to reset.

## Everyday commands

```bash
npm run dev
```

Builds `shared` once, then runs three processes together: the shared type watcher, the game server (http://localhost:3001) and the client (http://localhost:3000).

```bash
npm test
```

Runs every server test suite against a separate `server/prisma/test.db` that is created and seeded on the fly. Your dev database is never touched.

```bash
npm run typecheck
```

```bash
npm run test:e2e
```

Plays a full 3-player game in real browsers (Playwright) against its own server, database and production build of the client. Locally it uses the Microsoft Edge that ships with Windows; CI installs Chromium.

To play locally, run `npm run dev` and open http://localhost:3000 in a few browser windows (or private windows). Each tab is its own player.

## Credits

Card text from [Cards Against Humanity](https://www.cardsagainsthumanity.com/), used under the [Creative Commons BY-NC-SA 2.0](https://creativecommons.org/licenses/by-nc-sa/2.0/) licence. This project is free and non-commercial, and it is not affiliated with or endorsed by Cards Against Humanity LLC.

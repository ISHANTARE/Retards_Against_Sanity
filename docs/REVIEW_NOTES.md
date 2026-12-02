# Codebase Review: Handover from Antigravity

**Reviewed:** 2 Dec 2026, at commit `e24d351` ("game struct changes across P1,2,3")
**Scope:** every source file in `shared/`, `server/`, `client/`, plus the four docs, the seed data and the tests. No code was changed.

---

## Update: hardening sprint (branch `hardening`, 2 Dec 2026)

**Fixed and covered by tests** (`server/test/hardening.test.ts`, 19 tests):
- §1.1 Every socket payload and deck body is validated with Zod schemas in `shared/src/schemas`. Handler errors are caught, and the Socket.io message limit is 16 KB. A `null` payload now gets `INVALID_PAYLOAD` instead of crashing the server (checked against the real server too).
- §1.2 / §1.4 IDs and session tokens use `node:crypto`. Room codes use `crypto.randomInt`.
- §1.3 Stale-socket disconnects are ignored. On reconnect the old socket gets `SESSION_REPLACED` and is detached.
- §1.5 Settings are bounded (`SETTINGS_LIMITS`) by the schema, and the engine also clamps them. Mods are deduplicated and checked against the known list. A `NaN` wager is ignored.
- §1.6 A judge timer (90 s) auto-picks a winner. `TRIGGER_AFK_ACTION` only works if the judge has disconnected or 30 s have passed since the reveal. Defense Attorney gets a real timer. Nuclear Option restarts the submission timer. All timers go through a single `syncTimers` step, so any phase change gets the correct timer.
- §2.1 Nuclear Option and Steal no longer lose cards (Steal now swaps the two answers). Targeted cards check their target before being used up. X-Ray Specs works (private `XRAY_REVEAL`). NOPE! is no longer dealt. EMP respects Tinfoil Hat.
- §2.2 Auction is reachable (`PLACE_WAGER`). `drawRandomCharacterCard` returns `null` instead of crashing.
- §2.3 Duplicate card text is removed when decks are merged.
- §2.4 No more ghost players (`ALREADY_IN_ROOM`). Chat is built server-side with a length cap and a cooldown. The password is never sent to clients. A room-code collision throws instead of overwriting.
- §3 Deck writes are disabled in production until accounts exist. `authorId` is no longer read from the request body. Size limits are enforced. Tests use their own `prisma/test.db`.
- §4 `npm run dev` builds and watches `shared`. `@types/express` now matches Express 4. `dev.db` is untracked (`npm run db:setup`). Added CI (GitHub Actions: type-check + tests), a README and CAH credits.

**Owner rulings (2 Dec 2026), now implemented and covered by `server/test/house_rules.test.ts` (16 tests):**
- **Vanilla is vanilla.** The Side Deck is now an opt-in `SIDE_DECK` mod. It's once per round and pulls 2 white cards, and point cost is a host setting (`sideDeckCostsPoint`, default on).
- **White-card hand cap** of hand size + 3. An overflowing pull lets the player choose which pulled cards to keep (`WHITE_CARD_CHOICE` / `RESOLVE_WHITE_CHOICE`). The power-up tray stays at 5 with keep-or-burn, and a pending 6th card can no longer be overwritten.
- **Starting power-ups:** under 5 rounds → 0, 5–10 → 1, 11+ → 2.
- **Double Down availability** was confirmed as already correct: the mod gives 1 free use, and Power-Ups lets you pull more from the deck.
- **Villain Mode persona is secret** (only the judge sees it).
- **Steal Your Answer swaps answers** (confirmed). The anti-stall timers stay.
- **Challenge cards** are parked until there are ideas for them.
- **Double Down = a second answer.** Both answers are judged as separate anonymous entries. A win with either is +1, neither winning costs 1 point, and you need at least 1 point to use it. Nuclear Option refunds it, and the reveal no longer flags Double Down entries.

**Protocol v2 (done, see `docs/WEBSOCKET_PROTOCOL.md` §7 and `server/test/protocol_v2.test.ts`, 24 tests):**
- **Per-player `STATE_SYNC` snapshots** after every state change, carrying `phaseEndsAt` deadlines and `serverTime`. They never include other hands, the password, the Villain persona, or who submitted what. `REQUEST_SYNC` fetches a fresh one.
- **`ROUND_RESULTS` pause** (6 s) between the verdict and the next round, and after the last round before `GAME_OVER`. Submitted cards stay on show until the next round starts.
- **Lobby actions:** `LEAVE_ROOM`, `KICK_PLAYER` (host), `UPDATE_SETTINGS` (host, lobby only; changing decks reloads the cards), `PLAY_AGAIN` (host, after the game). A player who leaves mid-game keeps their score, but their seat can't be reclaimed.
- **Public room list:** `GET /api/rooms` (public rooms only, no secrets).
- **Cleanup sweep** every 30 s. A disconnected seat lasts 60 s in the lobby and 15 min mid-game. A room with nobody connected closes after 2 min (so a host can refresh), and a finished room after 10 min. A new host is always a connected player.
- **Client is on Next.js 16.4** (Turbopack builds clean). That cleared the postcss advisory.

**Playable vanilla client (done):** home (create, join by code, open rooms list, server status, CAH credit), lobby (invite code and link, host settings and deck picker, start), rounds (hand, judge view, anonymous reveal, crowning, results with winner stamp), game over and play again. The client is driven entirely by `STATE_SYNC`. Your seat is kept per tab, so a refresh reclaims it and a second tab joins as a new player. `e2e/vanilla-game.spec.ts` (Playwright, 3 tests) plays a whole 3-player game in real browsers and runs in CI.

**Reconnect & host rules (owner ruling, implemented):** back while cards are being chosen → play this round; back after judging starts → watch until next round; a card already played still counts. A disconnected host keeps the role for 30 s, then a random connected player takes over (immediately if they leave on purpose). Covered by `house_rules.test.ts` (Categories 6–7), a socket test in `protocol_v2.test.ts`, and a mid-round refresh in the browser test.

> The remaining work is now planned as milestones in [ROADMAP.md](ROADMAP.md). The list below is kept as history.

**Still open** (needs design work or belongs to the next phase):
- **TV / host-screen mode** (`isHostScreen`) is still ignored. Planned after personal-device mode.
- **Remaining `npm audit` items:** Prisma 6's CLI config tooling (cleared by the Prisma 7 upgrade with the Postgres move) and `ws` inside socket.io-client (only affects Node clients such as our tests, not browsers).
- Accounts and auth (which gates modded rooms and deck writes). Switch dev to Postgres.
- Game-design calls: NOPE! reaction window, Rhyme Time, the Steal challenge window, Hand Shackle duration, Cone of Shame timing, the Reverse Card info leak, Traitor rules, Final Boss, and whether Last Man Standing must strike every round.
- Biome/ESLint and moving tests to Vitest are deferred to keep this change focused.

---

## 0. Where the project actually stands

| Plan phase | Status | Notes |
| :--- | :--- | :--- |
| 1. Scaffolding | Mostly done | ESLint, a `lint` script and CI were planned but never added. |
| 2. DB, seeding, deck API | Done (no auth) | 52 decks, 663 black + 2,685 white cards. The deck API has no authentication at all. |
| 3. Game engine | Vanilla loop works | Vanilla CAH plays end to end. Several mods and power-ups are stubs or broken (see §2). |
| 4. Power-ups & mods | Partly done early | It was merged into Phase 3. About half of the effects work properly. |
| 5. Networking & rooms | Partial | Join and reconnect work, with some serious bugs. There's no lobby list, settings editing, leave/kick or play-again. |
| 6–9. UI, juice, audio, stress | Not started | The client is one placeholder page and a health check. |

**Verified:** `shared`, `server` and `client` all type-check cleanly. All 62 existing tests pass (37 edge-case + 25 engine). I ran them against a *copy* of `dev.db` because the tests write to the database.

The engine is a good base. `GameRoom` is a pure class with no I/O that returns events, and that's the right architecture for a game like this. The problems are mostly at the edges: input validation, timers, phase signalling and the effects that were left half-built.

---

## 1. Critical: fix before anyone else plays

### 1.1 One malformed message crashes the whole server (confirmed)
`server/src/socketHandler.ts:163`: `socket.emit('JOIN_ROOM', null)` from any client throws `TypeError: Cannot read properties of null` and the **Node process exits**, which ends every room on the server. I reproduced this. Every handler (lines 162–418) trusts its payload shape. `payload.whiteCardIds` could be a string or an object, `wager` could be `NaN`, and so on.
**Fix:** validate every socket payload and REST body with a Zod schema that lives in `shared`, and wrap handlers in a helper that catches errors.

### 1.2 Session tokens are guessable, so seats can be hijacked
`server/src/engine/CardPool.ts:48`: `uid()` is `prefix_<Date.now base36>_<global counter>`. The four tokens in one room were `sess_mx59olhr_2`, `_4`, `_6`, `_8`. The counter also leaks through IDs the server broadcasts (power-up IDs, submission IDs). Anyone who knows the room code can send `JOIN_ROOM` with a guessed `reconnectToken`, take over a player's seat and see their hand. `GameRoom.reconnectPlayer` (line 379) even accepts a token whose owner is still connected.
**Fix:** use `crypto.randomUUID()` for tokens and `crypto.randomInt` for room codes. Don't let a reconnect take over a seat whose socket is still live.

### 1.3 Reconnecting players get marked "disconnected" (confirmed)
`socketHandler.ts:421-430` and `RoomManager.ts:66`. When a phone drops and reconnects on a new socket, the old socket's mapping is never removed. Up to 45 s later (`pingInterval` + `pingTimeout`), the old socket's `disconnect` fires and marks the **reconnected** player `DISCONNECTED`. On mobile this will happen constantly. I reproduced it.
**Fix:** in `disconnect`, ignore the event unless `player.socketId === socket.id`. Also unregister the old socket id when a reconnect happens.

### 1.4 Anonymous judging isn't anonymous (confirmed)
Submission IDs come from the same sequential `uid()`. If you sort the IDs in `CARDS_REVEALED` and match them against the `SUBMISSION_RECEIVED` broadcasts (which carry `playerId` in submit order), you recover exactly who submitted what. My probe got 100% recovery. The server shuffles the array, but the IDs give the order away.
**Fix:** random IDs. Consider giving submissions throwaway IDs that are only mapped back to players on the server.

### 1.5 Client-controlled room settings aren't validated
`socketHandler.ts:98` passes `payload.settings` straight into `GameRoom`. The constructor clamp (`GameRoom.ts:209-216`) only applies `Math.max`:
- `maxRounds: NaN` stays `NaN`, so `currentRound > NaN` is never true and **the game never ends** (confirmed).
- `turnTimerSeconds: 1e10` is larger than `setTimeout`'s maximum (~24.8 days). Node then treats it as 1 ms and auto-submits for everyone instantly.
- There's no upper bound on `maxPlayers`, `handSize` (which can drain the deck), `selectedDeckIds` (one DB query per id) or the `activeMods` strings.
**Fix:** a Zod schema with `min`/`max` for each field and `z.enum(GameMod)` for mods.

### 1.6 Games can stall forever
- **No deliberation timer.** If the judge goes AFK after cards are revealed, nothing moves until someone sends `TRIGGER_AFK_ACTION`.
- **`TRIGGER_AFK_ACTION` can be abused** (`socketHandler.ts:389`). Any player can send it the moment cards are revealed and force a random winner, overriding the judge. `WAIT_FOR_JUDGE` does nothing.
- **A judge who disconnects outside SUBMISSION isn't handled.** `GameRoom.disconnectPlayer` (line 318) only handles the SUBMISSION phase.
- **Nuclear Option** (`GameRoom.ts:1478`) sets the phase back to SUBMISSION but nobody restarts the submission timer. The interception timer then sees the wrong phase and returns, so one AFK player blocks the room indefinitely (see §2.1).
- **Defense Attorney timer** (`socketHandler.ts:374`) has an empty callback. It also replaces whatever timer was running.

---

## 2. Engine bugs and incomplete features

### 2.1 Power-ups
| Power-up | Problem | Where |
| :--- | :--- | :--- |
| Nuclear Option | Every submitted card is **destroyed** (my probe went from 300 cards to 297) because submissions are cleared without being discarded. Clients get no `ROUND_START` or phase event, so their UI is never told the round restarted. No timer is restarted. | `GameRoom.ts:1478` |
| Steal Your Answer | By INTERCEPTION the thief has always submitted already, so their own submission is **overwritten and lost**. The victim ends up with nothing. The "5 s challenge window" isn't implemented. You can target the judge (or yourself) and waste the card. | `GameRoom.ts:1494` |
| X-Ray Specs, NOPE! | These are consumed but do nothing (`break`). | `GameRoom.ts:1546` |
| Rhyme Time | Sets `rhymeTimeActive`, which is never read or sent to clients. | `GameRoom.ts:1432` |
| EMP Jammer | Tinfoil Hat is supposed to give immunity from EMP, but EMP never checks for it. Duration is ambiguous: it covers the rest of the current round plus one more round. | `GameRoom.ts:658`, `1437` |
| Hand Shackle | The GDD says "for the next round". The code makes it **permanent**. | `GameRoom.ts:1530` |
| Cone of Shame | The GDD says post-judging, on a *non-winning* opponent. The code allows any time, on any target. | `GameRoom.ts:1538` |
| Reverse Card | If *anyone* is holding a Reverse Card, the verdict waits 10 s instead of auto-resolving, which tells everyone a Reverse Card is in play. `applyReverseCard()` (line 1136) is dead code. | `GameRoom.ts:1051` |
| Double Down | The GDD says you "submit 2 answers". The code requires exactly `pickCount` cards, so it really just doubles the points for one answer. | `GameRoom.ts:796`, `844` |
| Timing `'ANY'` | Works in LOBBY and GAME_OVER too. The judge can use offensive cards. | `GameRoom.ts:1676` |

### 2.2 Mods and modes
- **The Auction can't be used.** `placeAuctionWager` exists (`GameRoom.ts:1630`), but there's no `PLACE_WAGER` event in `ClientToServerEvents`.
- **INTERCEPTION is invisible.** `advanceToInterception()` (`GameRoom.ts:944`) emits nothing, and the window is a hardcoded 5 s (`socketHandler.ts:515`). Clients can't know when to use interception power-ups or wager.
- **Unimplemented:** Unhinged Debate, Black Market (mode), Villain Mode beyond drawing a card, the Plot Twist and Opposite Day constraints (purely social is fine, but nothing enforces or explains them), Event card `WORST_ANSWER_WINS`, and Private room QR codes.
- **The Traitor rules don't match the GDD.** The bonus is paid if the judge's "worst" mark equals the winner, *or* if the traitor's own card was marked worst. The second condition rewards the traitor for submitting the worst card. The variable `traitorMarkedWorst` is misnamed. Also, Traitor and Character Cards are mutually exclusive because of an `else if` (line 682). (`GameRoom.ts:1279`)
- **Final Boss:** the leader becomes judge for the last round, so the leader *can't score* and others can overtake them. Is that intended? (`GameRoom.ts:627`)
- **Defense Attorney:** the judge can skip `JUDGE_PICK_FINALISTS` and can pick a non-finalist as winner. Finalists' `playerId`s are broadcast before the verdict.
- **People's Court:** votes produce no event or live tally, and voting can't close early. Spectators and eliminated players can vote.
- `drawRandomCharacterCard` crashes if every type is excluded (`CardPool.ts:245`). This can't happen today, but it's a time bomb if new roles are added.

### 2.3 Round flow and UX
- **There's no results screen.** `ROUND_END` and the next `ROUND_START` and `HAND_UPDATE` go out in the same tick (`GameRoom.ts:1350`), so the winner reveal (the "CERTIFIED BANGER" moment the whole juice phase is built around) has no time on screen.
- **No phase or timer sync.** Clients never receive the current phase or a deadline timestamp, so they can't draw countdowns, and a reconnecting client can't rebuild the state. (`RoundStartPayload` has no `phaseEndsAt`.)
- **TV / host-screen mode is ignored.** `isHostScreen` is never read, so a TV display joins as a *player* and gets dealt cards and rotated in as judge.
- **Missing room actions:** leave room, kick, update settings in lobby (settings are fixed at create time), choose decks in lobby, list public rooms, play again.
- Players who join or reconnect never get added to the judge rotation (`playerOrder` is fixed at start).
- Multi-deck games have duplicates. 46 black and 137 white card texts appear in more than one deck, so picking US + UK gives duplicate cards in hands. Dedupe by text when merging decks.

### 2.4 Room and socket hygiene
- A socket that sends `CREATE_ROOM` or `JOIN_ROOM` twice leaves a **ghost player** in the first room. That ghost stays "connected" forever because its mapping was overwritten (`socketHandler.ts:144`, `214`).
- Disconnected players are never purged. The 15-minute reconnect TTL in the docs isn't implemented. Rooms in `GAME_OVER` stay in memory until every socket leaves.
- `CHAT_MESSAGE` re-broadcasts the client's payload as-is (`socketHandler.ts:412`). Anyone can spoof `playerName` or `playerId`, there's no length limit (Socket.io allows 1 MB by default) and no rate limit.
- `ROOM_JOINED.roomSettings` and `getPublicRoomList()` include the room **password** in plain text (`GameRoom.ts:270`, `RoomManager.ts:106`).
- If room-code generation collides 10 times in a row, `createRoom` overwrites the existing room (`RoomManager.ts:29-34`). It's unlikely, but should fail instead.
- There's no rate limiting, security headers or graceful shutdown, and every connection is logged with `console.log`.

---

## 3. Database and REST API
- **Every deck endpoint is unauthenticated.** Anyone can `PUT`, `DELETE` or `publish` any non-official deck, and `authorId` is read from the request body (`routes/decks.ts:86`).
- **The schema is SQLite, but the docs say Postgres.** `schema.prisma:2` is `sqlite`. The GDD (§2.1) says the local/production switch is "a single `DATABASE_URL` switch". That isn't true for Prisma, because `provider` is hard-coded. SQLite on Render's free tier would also be wiped on every spin-down (ephemeral filesystem).
- `GameMatch.activeMods` is a `String` in the schema but `String[]` in `DATABASE_SCHEMA.md`.
- Add `@@index([deckId])` on `BlackCard` and `WhiteCard`. Postgres doesn't index foreign keys automatically.
- Deck search loads every deck and filters in JavaScript (`deckService.ts:109`).
- Match history (`GameMatch`, `MatchPlayer`) is never written. `roundHistory` is collected and never used.
- `User.passwordHash` means rolling your own auth. Don't. Use Better Auth (Neon now has it managed) or Supabase Auth. Better still, start anonymous-first and add accounts only for the deck studio.
- **Tests write to the committed `dev.db`.** They create and delete decks there, so running `npm test` changes a tracked binary file. Tests need their own throwaway database.

---

## 4. Tooling and repo hygiene
- **A fresh clone can't run `npm run dev`.** `@ras/shared` resolves to `dist/`, which is gitignored, and the `dev` script never builds it. After that, any edit to shared types needs a manual rebuild or the server and client silently use stale types. Fix this with source-level imports (TS project references, or `exports` pointing at `src` for dev) or a `tsc -w` in `dev`.
- `client/next.config.ts:5` says shared "exports raw TypeScript". It doesn't: it exports compiled CJS.
- `server/package.json` uses `express ^4` with `@types/express ^5`. Those types belong to a different major version.
- `server/prisma/dev.db` (565 KB binary) is committed. It's generated by `npm run seed` and should be gitignored.
- There's no ESLint/Biome, no `lint` script, no CI, no README, no LICENSE and no `CLAUDE.md`/`AGENTS.md` for agents.
- The tests use a hand-rolled harness, not a real test runner, and the socket timers have no tests at all (they need fake timers).
- `'PUBLIC' as any` casts (`GameRoom.ts:132`, `RoomManager.ts:109`) come from not importing `RoomVisibility`. TS `enum`s are generally being dropped in favour of `as const` objects (they don't work with Node's type-stripping).
- The server uses `module: CommonJS` + `moduleResolution: node` (legacy). The modern choice is `nodenext`.

## 5. Docs drift
- The plan's Phase 4 lists **Point Siphon** and **VIP Pass**, which aren't in the GDD or the registry. The GDD lists 14 power-ups; the plan says "11-card".
- `DATABASE_SCHEMA.md` says "3,400+" cards; the actual count is 3,348.
- `WEBSOCKET_PROTOCOL.md` uses `gameState: LOBBY | IN_PROGRESS | ROUND_END | GAME_OVER`, but the code sends `GamePhase` values. About a dozen events in the code aren't in the protocol doc, and the doc's 4-char "custom room codes" are random in code.
- Seed data: 2 black cards have the wrong `pickCount` (`deck_theatre` "Let's take it from the top…" and `deck_retail` "You want ___? You can't handle ___!"). Both are pick 1, which is fine for the second card ("SAME CARD AGAIN"). Also, `ScrapedData/CAH_Extra.txt` (761 lines) is never imported.

---

## 6. Product and legal risks

**Decided by the owner (2 Dec 2026):**
- **The name stays "Retards Against Sanity".** It's an intentional comedic choice. The `docs/` GDD still calls the public title *Cards Against Sanity*, so that line should be updated to match.
- **Free for everyone, with no paywalls, ads or paid perks.** This fits the card licence's non-commercial clause.

- **Build personal-device mode first.** The UI will be built so TV / host-screen mode can be added later without a rewrite.
- **Login is only needed for modded games.** Vanilla needs no signup (just a name and a room code). Logging in unlocks power-ups, spice mods and game modes, plus deck saving and publishing. **In a modded room, every player must be logged in, not just the host.** The server rejects a `JOIN_ROOM` from a guest if the room has any mod enabled. The join screen should tell guests that and offer sign-in, rather than showing a bare error. One-click OAuth (Discord / Google) is planned so the login gate stays cheap.
- **House decks come after the game is built.** Official CAH decks are used until then.
- **Free-tier hosting is accepted.** That means a ~1-minute cold start after idle and live games ending on every deploy or restart.
- **Moderation is left to my judgement.** The plan is a report button on public decks, Blank cards and chat, an owner-only delete/ban path, and an 18+ notice on entry.

**Still to do:**
1. **Card licence obligations.** CAH card text is CC BY-NC-SA 2.0. Beyond staying non-commercial, it **requires attribution** (credit Cards Against Humanity and link the licence in a footer or credits screen) and **share-alike** (cards derived from theirs go out under the same licence). The CC licence covers the card text, not the "Cards Against Humanity" trademark, so the game shouldn't present itself as an official CAH product.
3. **"Chef Gordon" (`GORDON_RAMSAY`)** parodies a real person. That's low risk, but use a generic persona name in the UI.
4. **User-generated content.** Public decks, Blank cards and chat all need at least a report button, a mod/delete path and an 18+ notice.

---

## 7. Recommended modern stack (as of Dec 2026)

| Area | Current | Recommendation | Why |
| :--- | :--- | :--- | :--- |
| Frontend | Next 15.5 | **Next 16.4** (current stable) | Turbopack is stable, along with React Compiler and React 19.3 support. It's an easy upgrade now, while the client is empty. |
| Animation | (planned) Framer Motion | **Motion** (`motion/react`) | It's the same library, renamed. Add `prefers-reduced-motion` and a "screen shake" toggle. |
| Client state | none | **Zustand** store fed by socket events | Simple, and works outside React (sound and animation triggers). |
| Validation | none | **Zod 4** schemas in `shared` | One schema gives both runtime validation and the TS types. Fixes §1.1 and §1.5. |
| Realtime | Socket.io 4.8 | **Keep Socket.io**, enable `connectionStateRecovery` | The engine doesn't depend on the transport, and rooms are small and turn-based, so Colyseus or a rewrite isn't worth it. PartyKit's hosted platform shut down in Oct 2026. |
| Sync model | delta events only | **Per-player `STATE_SYNC` snapshot** (redacted) after every change, with `phaseEndsAt` deadlines. Keep the delta events just as animation and sound cues. | Makes reconnects, late joins and TV mode trivial, and gets rid of a whole class of desync bugs. |
| Timers | in socket layer | **Move them into the engine** as scheduled actions | Every timer becomes unit-testable, and bugs like the Nuclear stall can't happen. |
| ORM | Prisma 6.19 | **Prisma 7** (8 is still an RC) or Drizzle | Either way, switch to Postgres in dev too (Docker or a Neon branch) so dev matches prod. |
| DB host | (planned) Supabase/Neon | **Neon free** | Render's free Postgres expires after 30 days, and Supabase free pauses after inactivity. |
| Game server host | (planned) Render/Koyeb free | **Render free** works for playtests. **Fly.io** (~$2/mo) or Koyeb (card + $29 hold since Feb 2026) for always-on. | Render free sleeps after 15 min idle (WebSocket messages *do* keep it awake), takes ~1 min to wake, and **every deploy/restart kills all live games**. |
| Testing | custom harness | **Vitest** (fake timers) and **Playwright** (multiple browser contexts = multiple players) | Real reporters and watch mode, and E2E coverage of the multiplayer flow. |
| Lint/format | Prettier only | **Biome** (or ESLint 9 flat + typescript-eslint) + CI on GitHub Actions | |
| Audio | (planned) Howler | Keep Howler. Unlock audio on the first user tap (iOS autoplay rules). `navigator.vibrate` doesn't work on iOS Safari. | |
| Errors | console.log | **Sentry** free tier + **pino** logs | |

---

## 8. Suggested order of work
1. **Hardening sprint** (no new features): Zod validation, crypto IDs, the stale-socket fix, settings bounds, a deliberation timer, fixing or disabling the broken power-ups, a test DB, the `dev` script fix, Biome + CI.
2. **Protocol v2:** `STATE_SYNC` snapshots with deadlines, a results phase, events for interception/wager/leave/kick/settings/lobby list, TV mode. Update `WEBSOCKET_PROTOCOL.md` *before* coding it.
3. **Vanilla client first:** lobby → play → judge → results → game over, on phone and desktop, with Playwright covering a 3-player game.
4. Then the mods, one at a time, each with tests. Then juice and audio.

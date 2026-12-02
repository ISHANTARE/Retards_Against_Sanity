# Roadmap: What's Left to Build

**Written:** 2 Dec 2026. This supersedes the phase list in `retards_against_sanity_implementation_plan.md`, which was the original plan.
**Starting point:** vanilla CAH is fully playable in the browser (personal-device mode), the server is hardened and runs Protocol v2 (`STATE_SYNC` snapshots), and the owner's house rules are implemented and tested. See `REVIEW_NOTES.md` for the full history.

## How this roadmap works
- **Milestones are in order.** Each one ships something people can use, and later milestones build on earlier ones.
- **Every task has a "done when".** A task isn't finished until that's true *and* covered by a test: server rules in `server/test/`, player-facing flows in `e2e/` (Playwright).
- **🟡 Owner decision** marks something that needs the owner's call before it's built. They're all collected in [Decisions needed](#decisions-needed) at the end.
- **Ground rules that apply throughout:**
  - Vanilla stays vanilla. Everything extra is an opt-in mod.
  - It stays free: no ads, no paywalls.
  - Every player in a modded room must be logged in.
  - Free-tier hosting is fine.

---

## M1: Playtest build online
*Goal: friends can play the vanilla game from a link, on their phones.*

> **Status (2 Dec 2026): code ready, waiting on the owner's accounts.**
> - Done: boot-time deck seeding (an empty disk seeds in about 250 ms), CORS for several origins, a graceful-shutdown message, a "room closed" screen, a longer cold-start wait, `render.yaml`, `client/vercel.json` and the step-by-step guide [DEPLOYMENT.md](DEPLOYMENT.md).
> - Verified locally: Render's exact build and start commands on an empty database; deck writes return 503; disallowed origins are rejected; the restart message; a hard-restart recovery in the browser.
> - Left: the owner signs in to Render and Vercel and follows DEPLOYMENT.md; then the phone checks below.

| Task | Done when |
| :--- | :--- |
| Seed the official decks on server start, so it runs on an empty disk (Render's free disk is wiped on every restart) | A fresh server with no database file serves `deck_us` within one boot |
| Production config: `CLIENT_URL` / CORS for the Vercel domain, `NODE_ENV=production`, deck writes left switched off | Socket connects from the deployed site; `POST /api/decks` returns 503 |
| Deploy the game server to Render (free web service) | `GET /health` is reachable at the Render URL |
| Deploy the client to Vercel with `NEXT_PUBLIC_WS_URL` pointing at Render | The home page shows "Game server is up." |
| Cold-start UX check on a phone (server asleep, ~1 min wake) | The hamster message shows, then the page recovers on its own |
| A "the server restarted, your game ended" message instead of a silent freeze | Killing the server mid-game shows the message, with a way back to the home page |
| Run the browser tests against the deployed site (optional, manual run) | A full 3-player game passes against the live URLs |

**Needs from the owner:** a Render account and a Vercel account, each connected to the GitHub repo. The Vercel connector also needs authorising via `/mcp`.

---

## Progress (2 Dec 2026, end of session)
- **M1:** the game server is **live** at https://ras-game-server.onrender.com (Render, Singapore, free). The website is **blocked**: Vercel's GitHub app can't see the repo yet (owner action: GitHub → Settings → Applications → Vercel → give it access to `Retards_Against_Sanity`).
- **M3: done**, except the login gate (needs M2). That covers the mod picker by tier, presets, mod-specific settings, "first to X points", the room password, and the QR invite.
- **M4: done in the engine and UI.** That covers the reaction windows with NOPE! chains, Steal, the objection pause, Hand Shackle, Cone of Shame, the Traitor's accusations, the Last Man Standing auto-strike, the Final Boss prompt choice, the Unhinged Debate, the power-up tray, keep-or-burn, Double Down, Blank and Impersonate cards, the side deck, Auction wagers, Defense Attorney finalists, and the People's Court vote. Tests: `server/test/mods.test.ts` (20) plus a modded-round browser test.
  - The Cone of Shame sound and the power-up animations followed in M7 and M6.
- **M6: done**, apart from the 60 FPS phone trace. Motion is installed and used for:
  - the deal and the slam (dust ring and shake)
  - 2.5D card tilt and flick-to-play on phones
  - the foil and 🔥 badge for win streaks
  - the judge spotlight, gavel and CERTIFIED BANGER stamp
  - a cue for every power-up (for example, the nuke flash with embers and the knockout ring)
  - confetti at game over

  "Reduce motion" and a screen-shake toggle are respected.
- **M7: done.** Every `audioCue` is synthesised live with Web Audio, so there are no sound files, nothing copyrighted, and nothing to credit: it's streamer-safe by construction. Audio unlocks on the first tap. There's a volume slider and a mute toggle, both remembered per device. The countdown ticks only for players who still have to act. The TV shows a "Turn on sound" button.
- **M8: done**, apart from the slimmer phone "controller" view. `/tv/[code]` is a host screen with these properties:
  - It's not a player and never sees a hand.
  - It gets the public table (`TABLE_SYNC`) and only the public reactions; secret Steals stay secret.
  - It shows the big-screen layout and the join QR code.

  Browser test: a TV and 3 phones.
- **M9: done, except Sentry and pino** (Sentry needs the owner's account). It covers:
  - Rate limits per socket and per IP.
  - A bot load test (`npm -w server run load-test`).
  - A browser test for a dropped, flapping and slow connection.

  The load test found two bugs, now fixed:
  - Defense Attorney finalists never reached players' screens until the timer ran out.
  - The game-over snapshot said "round 7 of 6".

  The network test found a third: a judge whose connection dropped lost the role at once. Now a dropped judge keeps it, and only leaving or being kicked hands it on.
- **Not started:** M2 (needs Discord/Google sign-in credentials from the owner, and the Neon connector authorised) and M5 (needs M2).

## M2: Accounts, Postgres and the login gate
*Goal: people can sign in, and sign-in unlocks modded rooms and deck editing.*

| Task | Done when |
| :--- | :--- |
| Move to Postgres on Neon (free), and use Postgres in development too (a Neon branch or Docker) | Every test suite passes on Postgres |
| Upgrade to Prisma 7 (new config file, driver adapter) | Builds clean; Prisma's `npm audit` warnings are gone |
| Add indexes on `BlackCard.deckId` and `WhiteCard.deckId` | A migration adds them |
| Sign-in with Better Auth (or Neon's managed Better Auth): Discord and Google, one click, no passwords | A player can sign in and out; their session survives a refresh |
| Link the socket connection to the signed-in account (the server verifies the session; the client never just claims an identity) | The server knows which account a socket belongs to, or knows it's a guest |
| **Login gate:** rooms with any mod on refuse guests (`LOGIN_REQUIRED`); turning a mod on in the lobby prompts any guests to sign in; the game can't start until everyone has | Guests can't join or start a modded room; the join screen offers sign-in instead of a bare error |
| Deck writes require the signed-in owner (`authorId` comes from the session); switch them back on in production | Editing or deleting someone else's deck returns 403 |
| Write match history (`GameMatch`, `MatchPlayer`) at game over | A finished game shows up in the database |

**Depends on:** M1, so there's a live deployment to configure. **🟡 D1, D2.**

---

## M3: Finish the lobby
*Goal: hosts can set up any kind of room from the lobby.*

| Task | Done when |
| :--- | :--- |
| Mod picker grouped by tier (add-on cards, spice mods, game modes), using the descriptions in `MOD_REGISTRY` | The host toggles mods, and everyone sees them in their snapshot |
| Quick presets ("Vanilla", "Party chaos", "High stakes", …) as shortcuts for common mod sets | Picking a preset sets the matching mods |
| Mod-specific settings: Side Deck point cost (`sideDeckCostsPoint`), Defense Attorney timer, enabled power-up groups | They can be changed in the lobby and are applied in game |
| A room password field for the host | Joining a passworded room asks for the password |
| QR-code invite (rendered on the client from the invite link) | Scanning the code opens the join page |
| Optional "first to X points" end condition, if wanted | 🟡 D3 |

**Depends on:** M2 (mods require sign-in).

---

## M4: Mods in play
*Goal: every mod and power-up is playable in the UI. Built one at a time; each ships with engine tests and a browser test.*

### 4a. The power-up tray (one shared piece of UI, built first)
- A 5-slot tray with each card's name, its description, and when it can be played.
- Targeting for cards aimed at another player (Steal, Hand Shackle, Cone of Shame).
- Keep-or-burn when a 6th card is pulled. The `pendingPowerUp` and `pendingWhiteChoice` fields in `HAND_UPDATE` already carry this.
- A Double Down toggle that asks for a second answer.
- A visible **interception window** (5 s) with its countdown.
- Server: add an `ACTION_RESULT` acknowledgement, so the client can show *why* an action was refused (the engine currently just ignores invalid actions silently).

### 4b. Power-ups (engine done → UI and polish)
| Power-up | Remaining work |
| :--- | :--- |
| Double Down, Mulligan, Tinfoil Hat, Black Market Pass, EMP, Hand Knockout, Nuclear, X-Ray | UI and cues only |
| Steal Your Answer | UI, plus a **5 s challenge window** for the victim. 🟡 D4: what does "challenging" do? |
| Reverse Card | UI. Also fix the leak: today the verdict waits only when someone *holds* a Reverse Card, which tells everyone one is in play. 🟡 D5 |
| Hand Shackle | 🟡 D6: next round only (as the GDD says) or permanent (as coded)? |
| Cone of Shame | 🟡 D7: play it any time (as coded), or only after judging on a non-winner (as the GDD says)? |
| Rhyme Time | Show the constraint to everyone for the round. It's a social rule, not enforced by the server. |
| NOPE! | Build a reaction window. When a targeted power-up is played, the target gets N seconds to respond, and the effect resolves after that. Then switch NOPE! back on in the deck. 🟡 D8 |

### 4c. Spice mods
| Mod | Remaining work |
| :--- | :--- |
| Side Deck | UI: the pull button, the cost shown, and the keep-which-cards choice |
| The Double Down | Covered by the tray (4a) |
| The Auction | UI to place a wager during interception |
| Defense Attorney | Judge picks two finalists → defense timer → judge confirms. Decide how finalists "defend" (text chat for now) |
| People's Court | A live vote count; close early once the threshold is reached; only active players vote; UI for the veto window |
| The Traitor | 🟡 D9: settle the scoring rule (the current code rewards the traitor for submitting the worst card) |

### 4d. Game modes
| Mode | Remaining work |
| :--- | :--- |
| Speedrun, Survival, Apocalypse, Plot Twist | Show what's active and its effect. Apocalypse should announce each escalation |
| Villain Mode | Show the persona to the judge only; others get a "guess the persona" moment at results |
| Last Man Standing | 🟡 D10: must the judge strike someone every round? Add a strike UI and elimination → spectator view |
| The Final Boss | 🟡 D11: how do the others "defeat" the boss? |
| Unhinged Debate | Not designed yet. 🟡 D12 |
| Black Market | Not designed yet (trading cards, bribing with points). 🟡 D13 |

### 4e. Event, Wild and Character cards
- Show the round's event card next to the black card.
- Blank card: a text input to write your answer.
- Impersonate: choose who to copy.
- Character roles: show your own role card (the Traitor's stays secret).

**Depends on:** M3. **Suggested order:** 4a → Side Deck → Double Down → the simple power-ups → Event and Wild cards → spice mods → game modes → NOPE!.

---

## M5: Deck studio
*Goal: signed-in players create, edit and publish their own black-and-white decks.*

| Task | Done when |
| :--- | :--- |
| `/decks`: browse official and community decks, with search | The list loads quickly. Move search into the database query; it currently filters in memory |
| Create and edit: paste lines in bulk (one card per line), with blanks detected automatically for black cards | Pasting 100 lines makes 100 cards with the right pick counts |
| Publish and unpublish; use any public deck in a lobby | A published deck shows up in every host's deck picker |
| Report a deck; an owner-only moderation page to hide decks and ban accounts | A reported deck can be hidden by the owner in one click |
| Report buttons on Blank-card answers and chat messages | Reports reach the moderation page |

**Depends on:** M2.

---

## M6: The juice (visuals)
*Goal: every action feels physical and funny (GDD §6).*

- Install **Motion** (`motion/react`, formerly Framer Motion). Pick one technique per effect: CSS for small effects, Motion for choreographed sequences, and a canvas only for particles.
- Card physics: 2.5D tilt on hover and touch, a drag-to-play gesture on phones, and a foil shimmer for win streaks.
- The slam: screen shake and a dust ring when a card lands.
- Burned cards: a canvas particle burn for discarded and nuked cards.
- The courtroom: a judge spotlight during deliberation, a gavel on the verdict, and the "CERTIFIED BANGER" stamp.
- A cue for every power-up (`animationCue` from the registry).
- **Respect "reduce motion":** every effect needs a calm version. Add a screen-shake toggle.
- **Done when:** it runs at 60 FPS on a mid-range phone (Chrome performance trace), and with reduced motion on, nothing moves except the things a player directly triggered.

**Can start any time after M1.** It's independent of M2–M5.

---

## M7: Sound
*Goal: comedic timing through audio (GDD §6, plan Phase 8).*

> **Built differently from the plan:** the sounds are synthesised with Web Audio (`client/src/lib/sound.ts`) instead of played from files with Howler. No files means no licences, no downloads and a streamer-safe game by default.

- Howler.js, with audio unlocked on the first tap (iOS rules).
- The sounds mapped to `audioCue` (card sounds, burns, gavel, airhorn, vine boom, countdown ticks, fanfare, crowd).
- A master volume slider, a mute toggle, and a streamer-safe mode (no copyrighted stingers), remembered per device.
- **Done when:** every cue plays at the right moment, and muting is instant and remembered.
- **Sourcing:** only royalty-free or CC0 sound effects, with their credits listed.

---

## M8: TV / living-room mode
*Goal: one big shared screen, with phones as controllers (GDD §2.3).*

- `/tv/[code]`: joins as a host screen (`isHostScreen`) that is **not a player**: no hand, never the judge, not counted in the player total.
- Server: a separate spectator kind for host screens, plus a dedicated snapshot (the public table only).
- A big-screen layout: the black card, timers, the reveal sequence and the scoreboard, plus a QR code to join.
- Phones in TV mode get a slimmer "controller" view of the same game.
- **Done when:** a browser test plays a game with a TV screen plus 3 phones.

---

## M9: Hardening at scale
*Goal: rock-solid with real crowds (plan Phase 9).*

> **Status:** everything here is done except Sentry and pino. Graceful shutdown was done in M1.
> - **Limits:** `server/src/limits.ts`, tested in `server/test/limits.test.ts`.
> - **Load test:** `server/scripts/load-test.ts`. Last run: 21 rooms × 12 bots, all 126 rounds finished. Every snapshot passed its checks; the action-to-update delay was p95 10 ms; peak heap 58 MB.
> - **Network test:** `e2e/vanilla-game.spec.ts`, "a dropped or slow connection keeps your seat".

- Bot load test: 12 bot sockets per room, many rooms at once, firing random power-ups; state checks after every action.
- Network chaos: rapid disconnects, airplane-mode toggles, and slow 3G (Playwright network throttling).
- Rate limits per socket (actions per second) and per IP (room creation).
- Error monitoring with Sentry (client and server) and structured logs with pino.
- Graceful shutdown: tell rooms the server is restarting before a deploy.

---

## Ongoing: tooling and upkeep
Fit these in whenever there's a gap.
- **Linting:** Biome (or ESLint 9 + typescript-eslint), plus a `lint` script and a CI step.
- **Tests:** move the server's hand-rolled test harness to Vitest (fake timers for the socket timers).
- **Docs:** keep `WEBSOCKET_PROTOCOL.md` in step with the code. Consider generating the event list from the shared types.
- **Content:** your own house decks (after M4, as planned), and decide what to do with `ScrapedData/CAH_Extra.txt`.
- **Licence:** keep the CAH credit (CC BY-NC-SA 2.0) visible, and keep the game non-commercial.

---

## Decisions (answered by the owner, 2 Dec 2026)

Where the owner's answer left something open, the gap was filled in and is marked *(interpretation)*. Change any of these by saying so.

| # | Decision |
| :--- | :--- |
| D1 | **Sign-in:** Discord and Google only (one click; no passwords to store, no email service to run). Vanilla stays playable without an account. *(Chosen as best practice, as asked.)* |
| D2 | **Names:** an account has its own name, and every game still asks for a nickname (prefilled with the last one used). |
| D3 | **"First to X points"** is added as an optional way to end a game. The round limit still applies. |
| D4 | **Steal Your Answer** (swaps answers) can be played any time **before the judge picks a winner**. There's no challenge. The victim gets an anonymous popup, "Your card is being stolen!", with a **5 s** timer, during which they can play **NOPE!** to cancel it. Nobody learns who played it. |
| D5 | **Reverse Card:** with Power-Ups on, every verdict is followed by a short **objection pause** (5 s), so a pause no longer signals that someone holds a Reverse Card. Vanilla rooms have no pause. *(Interpretation: the owner answered "yes" to "always add a short pause".)* |
| D6 | **Hand Shackle** lasts **2 rounds**, then the hand size comes back. |
| D7 | **Cone of Shame** brands the target with a cone (shown next to their name until the end of the next round), plays an embarrassed sound on *their* device, and takes away **1 point** (never below 0). Playable any time during a round. |
| D8 | **NOPE!** opens a **5 s** reaction window, and a NOPE! can itself be NOPE'd (a chain: an odd number of NOPE!s cancels the card). You can't NOPE! a card you played yourself. |
| D9 | **The Traitor** *(designed by Claude, as asked)*: each round one non-judge is secretly the Traitor and plays as normal. While the judge deliberates, the other players may **accuse** someone. If **more than half** of them accuse the Traitor, the Traitor is caught and **loses 1 point**. Otherwise they get away with it and **gain 1 point**. The Traitor is revealed with the round results. |
| D10 | **Last Man Standing:** the judge never strikes anyone. At the end of each round, the game strikes the **lowest-ranked player** who wasn't judging, with an animation. Three strikes and you're out. *(Interpretation: ties for last place go to whoever played their card latest, since hesitation is punished; "removes" is read as the GDD's 3-strike elimination.)* |
| D11 | **The Final Boss:** for the last rounds, the leader becomes the permanent judge (the Boss). The **next three players in the rankings** each get one of those rounds, in which they **choose the next black card from 3 random options**. The challengers score as normal; anyone who overtakes the Boss by the end defeats them. |
| D12 | **Unhinged Debate:** after the judge picks a winner, a **debate window** opens (45 s). The other players argue against the choice (in chat or out loud), then the judge either **keeps** the winner or **switches** to another answer. If the judge doesn't decide, the original winner stands. *(Interpretation of "contest the choice".)* |
| D13 | **Black Market** is shelved: marked "coming later" and not selectable. |
| D14 | **Point Siphon and VIP Pass** are dropped. |
| D15 | **Challenge cards** stay parked. Some ideas are listed below for when there's time. |

**Challenge card ideas (for D15, not scheduled):** cards drawn alongside the black card that make one player do something to earn a bonus:
- **"Read it in a movie-trailer voice"** (voice chat): the judge awards +1 if they nailed it.
- **"Answer with your eyes closed"**: your hand is shuffled and face-down for this round.
- **"Hot seat"**: you must play within 5 seconds.
- **"Plead your case"**: you get a Defense-Attorney-style 20 s pitch, even with that mod off.

# Game Design Document & Narrative Specification
**Project Working Title:** Cards Against Sanity (Internal Ref / Working Title: *Retards Against Sanity*)  
**Version:** 1.0  
**Status:** Approved for Ideation & Architecture  

---

## 1. Executive Summary & Vision
Traditional *Cards Against Humanity (CAH)* revolutionized party games in 2011, but modern digital play suffers from several glaring flaws:
- Stale hands with unplayable cards.
- Severe downtime for non-judge players.
- Subjective judge bias with zero counterplay.
- Lack of tactile juice, dynamic animations, and comedic pacing.

This project transforms the core prompt-and-answer format into a **high-octane, kinetic, fully customizable multiplayer party battler**. Combining the absurd humor of CAH, the disruption mechanics of *Uno* and *Exploding Kittens*, and the risk/reward economy of *Balatro*, it introduces:
- **A strictly modular rule-engine** supporting pure vanilla play or any combination of mutators.
- **2.5D hyper-kinetic visual juice** (screen shakes, card incinerations, holographic foils, and courtroom spotlights).
- **Tactical power-ups, active vetoes, and judge objections**.
- **A custom deck creator and public community deck library**.

---

## 2. Platform Architecture & Free-Tier Scalability

### 2.1 Deployment Topology (Option A: Decoupled Free-Tier Split)
To ensure the game is 100% cost-free to host indefinitely while delivering high-speed global performance, the application adopts a decoupled production topology:
- **Frontend Client (Vercel - Free Tier):**
  - Next.js (React), Tailwind CSS, Framer Motion (2.5D CSS3D transforms), Canvas Confetti/Particles, Howler.js.
  - Deployed on Vercel's global Edge/CDN network with zero cold starts, fast asset delivery, and automatic SSL.
  - Dynamically connects to the WebSocket backend via `NEXT_PUBLIC_WS_URL`.
- **Game Engine & WebSocket Server (Render / Koyeb - Free Tier):**
  - Node.js / Bun with Socket.io / `ws` running the authoritative, event-driven 7-phase state machine.
  - Runs as a persistent long-lived Web Service supporting uninterrupted WebSockets (750 free instance hours/month).
  - Exposes an HTTP health check endpoint (`/health`) allowing the frontend to detect and display cold-start warm-ups.
- **In-Memory Room State & Session Cache (Native Node.js `Map` + Optional Redis):**
  - Active rooms, timers, and transient reconnect tokens run natively in-process via Node.js memory (`Map<string, Room>`).
  - **Zero required external dependencies:** eliminates the requirement for paid or usage-capped Redis instances on the free tier.
  - Pluggable adapter interface: optional Redis support via `USE_REDIS=true` (e.g., Upstash free tier) can be toggled without changing core logic.
- **Persistence Layer (Supabase / Neon - Free Tier PostgreSQL):**
  - PostgreSQL managed database via Prisma ORM for user accounts, custom decks, public card catalog, and match histories.
  - Free 500MB storage tier with connection pooling and automated backups.
  - Local development runs seamlessly on SQLite or local Postgres via a single `DATABASE_URL` switch.

### 2.2 Free-Tier Resilience & Cold-Start Handling
- **Hamster Wake-up UX:** If the free-tier backend (Render/Koyeb) is asleep after 15 minutes of inactivity, the frontend detects pending connection during initial ping and renders a comedic loading status:  
  *`"Waking up the hamster powering our game server... (takes ~20-30s on free tier)"`*
- **Auto-Reconnection Handshake:** Socket.io client automatically executes exponential backoff polling until the server responds, immediately transitioning players into the lobby without requiring page refreshes.

### 2.3 Dual-Display Modes
1. **Living Room / TV Mode:** A designated display acts as the host/spectator screen (cinematic camera sweeps, timers, audio, large-screen card reveals), while players use smartphones or laptops as dedicated controllers with tactile card-flinging physics.
2. **Personal Device Mode:** In remote/Discord play, every player’s interface seamlessly splits into a communal table (top 45%) and private interactive hand/power-up tray (bottom 55%).

### 2.4 Resiliency & Session Handling
- **Anti-stall timers (all modes, including vanilla):** 45s to submit (auto-submits a card) and 90s for the judge (a random winner is picked). Players can force an AFK judge's pick once the judge disconnects or 30s after the cards are revealed.
- **Mid-Game Reconnection:** Disconnected players keep their hand, score and power-ups (session token, 15-minute window).
  - **Back while cards are still being chosen:** they play this round as normal.
  - **Back after judging has started:** they watch the rest of the round and are dealt back in next round.
  - **Played a card, then disconnected:** the card still counts and can win.
- **Host Disconnects:** the host keeps the role for **30 seconds**. If they're back in time nothing changes; otherwise a **random connected player** becomes host. A host who leaves on purpose hands over immediately (also to a random player).
- **AFK Mitigation:** If a judge or player stalls, active room members are given on-screen prompt buttons: `[Wait for Judge]` or `[Assign Random / Rotate Judge]`.
- **Room Types:**
  - **Public Rooms:** Listed in the public lobby with player count and active mod tags.
  - **Private Rooms:** Protected by password lock, custom 4-character room codes, and direct QR code join links.

---

## 3. Vanilla Base & Modular Architecture ("Vanilla by Default, Chaos by Choice")

The core game engine runs **100% pure Vanilla Cards Against Humanity** (Black prompt cards + White answer cards only) when no mods are enabled. Every power-up, special card type, rule modifier, and alternate game mode is an **opt-in add-on** toggled in the room lobby.

Every round strictly adheres to an authoritative 7-phase lifecycle hook system, ensuring any combination of mods and power-ups execute without race conditions or game-breaking state desync:

```
[1. ROUND INIT] ──> [2. PROMPT REVEAL] ──> [3. SUBMISSION] ──> [4. INTERCEPTION]
                                                                        │
[7. SCORE & DECAY] <── [6. VERDICT & VETO] <── [5. DELIBERATION] <──────┘
```

1. **Phase 1: Round Init**
   - Active judge rotates. Black card drawn.
   - If **Event Cards** mod is enabled, 1 Event Card is drawn alongside the Black Card.
   - If **Character Cards** / **Villain Mode** / **The Traitor** are enabled, role cards are assigned visually upon judge selection.
   - Passive triggers fire (*Plot Twist*, *Apocalypse Mode* escalations, EMP/Tinfoil Hat decay).
2. **Phase 2: Prompt Reveal**
   - Black card (and active Event/Character cards, if enabled) display with animated slam.
3. **Phase 3: Submission Window**
   - Players select white card(s) from hand (including **Wild White Cards** like *Blank* or *Impersonate* if the Wild Cards mod is enabled).
   - Timers run (*Speedrun* mod enforces 10s countdown).
   - **Side Deck** (only if the *Side Deck* mod is on, never in vanilla): see §5.1 for the rules.
   - **Double Down:** The player submits a **second, separate answer**. Both go to the judge as independent anonymous entries, which raises the player's odds (handy in a tie-break). A win with either answer is the normal **+1**. If **neither** wins, the player **loses 1 point**, so using it requires at least 1 point. If *The Double Down* mod is enabled, each player starts with 1 free use; if *Power-Ups* are enabled, players can pull *Double Down* power-up cards from the deck to use it again. Disabled in Vanilla.
4. **Phase 4: Interception & Chaos Window**
   - Cards are locked face-down on the table.
   - If enabled, offensive power-ups (*Steal Your Answer*, *The Nuclear Option*, *X-Ray Specs*) and *The Auction* wagers trigger here.
5. **Phase 5: Deliberation & Objection**
   - Impersonate Wild Cards resolve to their target's submitted answer.
   - Judge flips and reads submitted cards.
   - **The Defense Attorney Mod:** Judge selects their Top 2 finalists. A configurable timer (default 60s) activates for oral or in-game chat defense/cross-examination. Judge then confirms the winner.
6. **Phase 6: Verdict & Veto**
   - Judge selects the winning card.
   - *Reverse Card* forces 2nd place to win.
   - *The People's Court* allows a 66% majority vote among players to overturn the judge's decision.
7. **Phase 7: Scoring & Decay**
   - Points credited. Wagers settled.
   - *Survival Mode* / *Last Man Standing* evaluate streaks or eliminations.
   - Fresh cards dealt from the communal draw deck to replenish hands (containing White Cards, plus randomized Power-Up cards when the Power-Ups mod is enabled).

---

## 4. Add-On Card Systems & Power-Up Taxonomy

### 4.1 Distinct Add-On Systems (Opt-In Only)
1. **Power-Up Cards** *(Modifier · Chaos · Punishment)*:
   - Held in the player's separate Power-Up tray (max **5 slots**; burn-to-discard modal triggers on a 6th pull).
   - When the **Power-Ups** mod is enabled, players receive starting power-ups scaled by match length (**under 5 rounds: 0 · 5–10 rounds: 1 · 11+ rounds: 2**) AND can pull randomized/luck-based power-ups from the communal drawing deck.
   - **Full tray:** if a 6th power-up is pulled, the player chooses which to keep: they burn either one of their 5 slotted cards or the new card. Only one such choice can be open at a time.
   - Grouped into 3 categories:
     - **Modifier Cards:** Alter how answers are submitted or scored (*Double Down*, *Rhyme Time*).
     - **Chaos Cards:** Tactical disruptions, counters, and resets (*EMP Jammer*, *NOPE!*, *Hand Knockout*, *The Reverse Card*, *Steal Your Answer*, *The Nuclear Option*, *X-Ray Specs*, *Card Mulligan*, *Tinfoil Hat*, *Black Market Pass*).
     - **Punishment Cards:** Inflict penalties on opponents or losing players (*Hand Shackle*, *Cone of Shame*).
2. **Event Cards** *(Table-Wide Round Rules)*:
   - Drawn **alongside the Black Card** at the start of a round to alter rules for the entire table for that round (not held in player hands).
3. **Character Cards** *(Visual Role Assignments)*:
   - Shown visually as cards that assign a role or persona to the **Judge** or a **Player** when the judge is selected (e.g., *Villain Mode* personas, *The Traitor* saboteur, or round perks).
4. **Wild Cards** *(Special White Cards)*:
   - Mixed into players' White Card hands when enabled (e.g., *Blank White Card* for custom typed answers, *Impersonate Card* to copy a chosen player's submitted answer).

### 4.2 Power-Up Catalog
| Power-Up | Group | Timing | Effect |
| :--- | :--- | :--- | :--- |
| **Double Down** | Modifier | Submission / Instant | Submit a second, separate answer. A win with either is +1; if neither wins, lose 1 pt (needs ≥1 pt to use). Players also start with 1 free use when *The Double Down* mod is active. |
| **Rhyme Time** | Modifier | Submission | Forces submitted answers in the round to fit a rhyming constraint. |
| **EMP Jammer** | Chaos | Start of Round | Disables all power-up usage lobby-wide for 2 consecutive rounds. |
| **NOPE!** | Chaos | Instant Reaction | Cancels an opponent's activated power-up (e.g., stops a Steal or Nuke). *(Not dealt until its reaction window is built.)* |
| **Hand Knockout** | Chaos | Submission Phase | Instantly discards 1 random card from every opponent's hand. |
| **The Reverse Card** | Chaos | Post-Judging | Forces the judge to award the win to their 2nd place pick. |
| **Steal Your Answer** | Chaos | Interception | **Swaps** your face-down answer with an opponent's: you get theirs and they get yours. *(Planned: victim gets a 5s challenge window.)* |
| **The Nuclear Option** | Chaos | Interception | Incinerates all submitted cards, draws completely fresh hands, and restarts the round. |
| **Card Mulligan** | Chaos | Submission Phase | Discards player's entire white card hand and draws a fresh set for free. |
| **X-Ray Specs** | Chaos | Interception | Reveals 2 random face-down submissions before the judge flips them. |
| **Tinfoil Hat** | Chaos | Passive | Grants immunity against Steals, Hand Knockouts, and EMPs for 3 rounds. |
| **Black Market Pass** | Chaos | Any | Grants 1 free Side-Deck pull (2 cards) without deducting a point. |
| **Hand Shackle** | Punishment | Interception / Any | Target opponent's max hand size drops by 1 for the next round. |
| **Cone of Shame** | Punishment | Post-Judging | Brands a non-winning opponent with the Cone of Shame and deducts 1 point (floored at 0). |

---

## 5. Spice Modifiers & Game Modes Catalog

> **Owner rulings of 2 Dec 2026 (D1–D15 in [ROADMAP.md](ROADMAP.md#decisions-answered-by-the-owner-2-dec-2026)) take precedence over this section where they differ.** That covers the Traitor (accusations), Last Man Standing (automatic strikes), the Final Boss (challengers pick prompts), Unhinged Debate (a contest window), Steal and NOPE! (reaction windows), Hand Shackle (2 rounds), Cone of Shame, and Black Market (shelved).

All mods and modes can be toggled independently or combined in custom lobbies:

### 5.1 Spice Modifiers (Round-Level Add-Ons)
- **The Defense Attorney:** Judge selects Top 2. Finalists get 60 seconds (customizable) to debate via text chat or voice. The judge re-evaluates and locks the winner.
- **The People's Court:** Non-judges can initiate a mob vote to veto an egregious judge decision with a 66% supermajority.
- **The Traitor:** A randomly designated secret saboteur earns bonus points if the judge selects the objectively worst answer.
- **The Auction:** Players wager up to 2 points on their own submission for double payoff or loss upon defeat.
- **The Double Down:** Every player starts with 1 free Double Down (submit a second answer: +1 if either wins, −1 if neither does). Extra Double Down power-ups can be pulled from the deck if Power-Ups are enabled.
- **The Side Deck:** Once per round, during submission and before submitting, a non-judge player may pull **2 extra white cards** from the communal deck.
  - **Point cost is a host setting** (on/off before the game starts). When on, each pull costs 1 point and needs at least 1 point.
  - **White-card hand cap:** a player can never hold more than *hand size + 3* white cards (10 by default). If a pull would go over, the player chooses which of the pulled cards to keep; the rest are discarded. With a full hand the side deck can't be used.
  - With *Power-Ups* on, a pull can also yield a power-up (tray rules in §4.1).

### 5.2 Game Modes (Session-Level Overhauls)
- **Apocalypse Mode:** Every 5 rounds, a permanent, escalating mutator is injected into the match.
- **Last Man Standing:** Every round, the worst answer gets eliminated. Three eliminations and you're out.
- **Villain Mode:** The judge is secretly assigned a Villain Character personality and must judge according to that personality. Only the judge sees the persona; everyone else has to guess it.
- **Unhinged Debate:** Two players must argue opposite sides of an absurd proposition using their cards.
- **Speedrun:** 10-second submission window; hesitation triggers an automatic random card drop.
- **Black Market:** Players can trade, auction, or negotiate white cards before submitting.
- **Survival Mode:** Winning gives you a point, but losing 3 consecutive rounds permanently reduces max hand size by 1 card.
- **The Final Boss:** The player with the most points becomes the final judge, and everyone else gets one attempt to defeat them.
- **Plot Twist:** Every 3 rounds, introduces a mandatory comedic constraint (e.g., literal interpretation, worst answer wins).

---

## 6. Visual, Tactile & Audio Experience ("The Juice")

- **2.5D Kinetic Stage:** CSS 3D transforms, perspective tilts on pointer move, snappy spring physics via Framer Motion, and particle bursts.
- **Tactile Slams & Discards:** Playing a card triggers screen shake, comic dust rings, and heavy audio thuds. Rejected cards burn, shatter, or get shredded off screen.
- **Dynamic Multi-Channel SFX:**
  - Gavel smashes and courtroom stingers for *Defense Attorney*.
  - Klaxons, sirens, and Geiger counter clicks for *The Nuclear Option*.
  - Reverse tape rewinds and pitch bends for *The Reverse Card*.
  - Coin rings and cash registers for *Side-Deck* and *Auction* wagers.
  - Crowd cheers, boos, and vine booms for round outcomes.

---

## 7. Deck Builder & Developer Extensibility

### 7.1 Card & Deck Schema (Black & White Cards Only)
Official and custom community decks contain strictly **Black Cards** and **White Cards**. Power-ups, Event Cards, Character Cards, and Wild Cards are system-level add-ons toggled via room mods, never bundled inside custom user decks:
```typescript
interface CardDeck {
  id: string;
  name: string;
  description: string;
  authorId: string;
  isPublic: boolean;
  blackCards: Array<{ text: string; pick: number }>;
  whiteCards: string[];
}
```

### 7.2 Custom Deck Management
- **Dashboard Deck Builder:** Logged-in users can create custom decks, paste bulk CSV/text lines, manage cards, and toggle visibility.
- **Public Decks Library:** Community-created packs can be browsed, searched, and pulled into any host's lobby.
- **Developer Extensibility:** New card types, sound cues, and phase hooks can be added to the registry without modifying core game loop mechanics.

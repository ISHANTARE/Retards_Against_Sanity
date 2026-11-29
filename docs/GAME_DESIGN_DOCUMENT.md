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
- **Mid-Game Reconnection:** Disconnected players retain their hand, score, and power-up inventory via session tokens. Upon reconnecting, they spectate the active round and seamlessly rejoin interactive play at the beginning of the next round.
- **AFK Mitigation:** If a judge or player stalls, active room members are given on-screen prompt buttons: `[Wait for Judge]` or `[Assign Random / Rotate Judge]`.
- **Room Types:**
  - **Public Rooms:** Listed in the public lobby with player count and active mod tags.
  - **Private Rooms:** Protected by password lock, custom 4-character room codes, and direct QR code join links.

---

## 3. The 7-Phase Event-Driven Game Loop

Every round strictly adheres to an authoritative 7-phase lifecycle hook system, ensuring any combination of mods and power-ups execute without race conditions or game-breaking state desync:

```
[1. ROUND INIT] ──> [2. PROMPT REVEAL] ──> [3. SUBMISSION] ──> [4. INTERCEPTION]
                                                                        │
[7. SCORE & DECAY] <── [6. VERDICT & VETO] <── [5. DELIBERATION] <──────┘
```

1. **Phase 1: Round Init**
   - Active judge rotates. Black card drawn.
   - Passive triggers fire (*Plot Twist*, *Apocalypse Mode* escalations).
2. **Phase 2: Prompt Reveal**
   - Black card displays with animated slam.
   - *Wildcards* or *Villain Mode* personality modifiers take effect.
3. **Phase 3: Submission Window**
   - Players select white card(s) from hand.
   - Timers run (*Speedrun* mod enforces 10s countdown).
   - Side-Deck Pull available: Pay 1 point to draw 2 extra cards (no negative point balances allowed).
4. **Phase 4: Interception & Chaos Window**
   - Cards are locked face-down on the table.
   - Offensive power-ups can trigger: *Steal Your Answer*, *The Nuclear Option*, or *The Auction* wagers.
5. **Phase 5: Deliberation & Objection**
   - Judge flips and reads submitted cards.
   - **The Defense Attorney Mod:** Judge selects their Top 2 finalists. A configurable timer (default 60s) activates for oral or in-game chat defense/cross-examination. Judge then confirms the winner.
6. **Phase 6: Verdict & Veto**
   - Judge selects the winning card.
   - *Reverse Card* forces 2nd place to win.
   - *The People's Court* allows a 66% majority vote among players to overturn the judge's decision.
7. **Phase 7: Scoring & Decay**
   - Points credited. Wagers settled.
   - *Survival Mode* checks consecutive loss streaks.
   - Fresh white cards dealt to replenish hands to baseline (default: 7 or 10 cards).

---

## 4. Power-Up System & Rarity Economy

### 4.1 Starting Allocation & Inventory Limit
- **Initial Allocation:** Scaled by match length (e.g., 1 starting power-up for a 10-round game; 2 starting power-ups for a 15-round game).
- **Deck Distribution:** Power-ups appear as weighted, rare cards shuffled directly into the communal drawing deck.
- **Inventory Cap:** Maximum **5 power-ups** per player.
- **Burn-to-Discard Mechanic:** If a player with 5 power-ups draws another, a modal prompts them to choose one card to incinerate. The selected card burns away in real-time flame particles.

### 4.2 Power-Up Catalog
| Power-Up | Type | Timing | Effect |
| :--- | :--- | :--- | :--- |
| **EMP Jammer** | Disruption | Start of Round | Disables all power-up usage lobby-wide for 2 consecutive rounds. |
| **NOPE!** | Counter | Instant Reaction | Cancels an opponent's activated power-up (e.g., stops a Steal or Nuke). |
| **Hand Knockout** | Attack | Submission Phase | Instantly discards 1 random card from every opponent's hand. |
| **The Reverse Card** | Mutator | Post-Judging | Forces the judge to award the win to their 2nd place pick. |
| **Steal Your Answer** | Heist | Interception | Steals an opponent's face-down submission; victim receives a 5s challenge window. |
| **The Nuclear Option** | Reset | Interception | Incinerates all submitted cards, draws completely fresh hands, and restarts the round. |
| **Card Mulligan** | Economy | Submission Phase | Discards player's entire white card hand and draws a fresh set for free. |
| **X-Ray Specs** | Intel | Interception | Reveals 2 random face-down submissions before the judge flips them. |
| **Double Down** | Gamble | Submission Phase | Allows submitting 2 answers. If neither wins, player loses 1 point (requires > 0 points). |
| **Tinfoil Hat** | Defense | Passive | Grants immunity against Steals, Hand Knockouts, and EMPs for 3 rounds. |
| **Black Market Pass** | Economy | Any | Grants 1 free Side-Deck pull (2 cards) without deducting a point. |

---

## 5. Game Modes & Modifiers Catalog

All modes can be toggled independently or combined in custom lobbies:
- **The Defense Attorney:** Judge selects Top 2. Finalists get 60 seconds (customizable) to debate via text chat or voice. The judge re-evaluates and locks the winner.
- **The People’s Court:** Non-judges can initiate a mob vote to veto an egregious judge decision with a 66% supermajority.
- **The Traitor:** A randomly designated secret saboteur earns bonus points if the judge selects the objectively worst answer.
- **The Auction:** Players wager up to 2 points on their own submission for double payoff or loss upon defeat.
- **Speedrun:** 10-second submission window; hesitation triggers an automatic random card drop.
- **Apocalypse Mode:** Every 5 rounds, a permanent, escalating mutator is injected into the match.
- **Survival Mode:** Failing to score for 3 consecutive rounds permanently reduces max hand size by 1 card.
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

### 7.1 Card & Deck Schema
All game data is serialized in clean, extensible JSON formats:
```typescript
interface CardDeck {
  id: string;
  name: string;
  description: string;
  authorId: string;
  isPublic: boolean;
  blackCards: Array<{ text: string; pick: number }>;
  whiteCards: string[];
  customPowerups?: string[];
}
```

### 7.2 Custom Deck Management
- **Dashboard Deck Builder:** Logged-in users can create custom decks, paste bulk CSV/text lines, manage cards, and toggle visibility.
- **Public Decks Library:** Community-created packs can be browsed, searched, and pulled into any host's lobby.
- **Developer Extensibility:** New card types, sound cues, and phase hooks can be added to the registry without modifying core game loop mechanics.

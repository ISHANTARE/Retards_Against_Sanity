# Implementation Plan: Retards Against Sanity (Web Game)

> **Status (2 Dec 2026):** this is the original plan, kept for reference. Phases 1–3 and most of 5 are done, and parts of it were superseded by owner rulings. **The current plan for the remaining work is [ROADMAP.md](ROADMAP.md).**

A progressive, step-by-step engineering roadmap to build a high-performance, real-time, animation-rich multiplayer party battler.

---

## Architecture Overview (Option A: Decoupled Free-Tier Topology)

```mermaid
flowchart TD
    subgraph ClientLayer [Frontend: Vercel - Free Tier CDN]
        MobileView["Mobile Controller (/play)"]
        TVView["TV / Living Room Host (/tv)"]
        PersonalView["Desktop Personal Screen"]
        DeckStudio["Custom Deck Studio (/decks)"]
        ColdStart["Hamster Wakeup Screen (on sleep)"]
    end

    subgraph AudioMotion [Motion & Sound Subsystems]
        Framer["Framer Motion + 2.5D CSS3D"]
        Particles["Canvas Particle Incinerator"]
        AudioEngine["Howler.js Comedic Sound Engine"]
    end

    subgraph ServerLayer [Backend: Render / Koyeb Web Service - Free Tier]
        HealthPing["GET /health (Wakeup Detection)"]
        WSGateway["WebSocket Gateway (Socket.io / ws)"]
        HookEngine["7-Phase State Machine & Hook Engine"]
        PowerupManager["Power-Up Inventory & Resolution (5-Slot Cap)"]
        RoomManager["Room & Matchmaking Registry"]
    end

    subgraph DataLayer [Storage & Persistence: Supabase / Neon - Free Tier]
        PrismaORM["Prisma ORM"]
        DB["PostgreSQL (Decks, Users, Stats)"]
        InMemoryState["In-Memory Map State (Zero-cost native)"]
        OptionalRedis["Optional Redis Adapter (Upstash free tier)"]
    end

    ClientLayer <-->|Real-Time WS via NEXT_PUBLIC_WS_URL| WSGateway
    ClientLayer --> AudioMotion
    WSGateway <--> HookEngine
    HookEngine <--> PowerupManager
    HookEngine <--> RoomManager
    HookEngine <--> InMemoryState
    InMemoryState -.-> OptionalRedis
    WSGateway <--> PrismaORM
    PrismaORM <--> DB
```

---

## Phase Breakdown

### Phase 1: Project Scaffolding & Foundations
*Goal: Establish a modern, clean full-stack codebase with shared types and hot-reloading.*
- **Monorepo / Clean Next.js Structure:** Next.js (App Router), TypeScript, Tailwind CSS, Lucide icons.
- **WebSocket Server Integration:** Set up an integrated WebSocket server (Node.js HTTP + `Socket.io` or `ws`) sharing ports and typing with Next.js.
- **Shared Types Module (`@/types/game`):**
  - Event payloads as defined in [WEBSOCKET_PROTOCOL.md](file:///c:/Users/Admin/VIT_Projects/Retards_Against_Sanity/docs/WEBSOCKET_PROTOCOL.md).
  - Data contracts: `Player`, `Room`, `BlackCard`, `WhiteCard`, `PowerUpCard`, `GameState`, `RoundPhase`.
- **Development Tooling:** ESLint, Prettier, strict TypeScript configs, and npm run scripts (`dev`, `build`, `lint`, `test`).

---

### Phase 2: Database Layer, Seeding & Deck Studio
*Goal: Persistent storage for official cards, custom user decks, and public deck catalog.*
- **Prisma Setup:** Implement the schema defined in [DATABASE_SCHEMA.md](file:///c:/Users/Admin/VIT_Projects/Retards_Against_Sanity/docs/DATABASE_SCHEMA.md).
- **Core Seeding Script:**
  - Standard Base Pack (300+ white cards, 80+ black cards).
  - Unhinged / Absurd Expansion pack.
  - Complete 11-card Power-Up registry.
- **Deck Management API:**
  - `GET /api/decks`: Browse official and community decks.
  - `POST /api/decks`: Create custom deck with black/white cards.
  - `GET /api/decks/:id`: Fetch deck details and cards for room hosting.

---

### Phase 3: The Authoritative 7-Phase Game Loop Engine
*Goal: A headless, fully tested state machine running on the server that controls the match with zero desync.*
- **State Machine Implementation:**
  - `Phase 1: ROUND_INIT` — Card dealing, round counter, plot twist evaluation, EMP decay check.
  - `Phase 2: PROMPT_REVEAL` — Black card drawn, timer starts.
  - `Phase 3: SUBMISSION` — Hidden white card collection, side-deck draw (-1 pt).
  - `Phase 4: INTERCEPTION` — Power-up window (Steal, Nuclear Option, Hand Knockout).
  - `Phase 5: DELIBERATION` — Anonymous card reveals, Defense Attorney 2-card finalists + 60s objection timer.
  - `Phase 6: VERDICT_AND_VETO` — Judge picks winner; Reverse Card and People's Court veto windows.
  - `Phase 7: SCORE_AND_DECAY` — Points allocated (no negatives), power-up decay, victory threshold check.
- **Headless Simulation Harness:** Unit test suite that runs a 4-player headless game from start to finish across 15 rounds with randomly injected power-ups.

---

### Phase 4: Power-Up System & Mod Matrix
*Goal: Robust handling of special abilities and rule mutators without deadlocks.*
- **5-Slot Inventory Engine:**
  - Scaled distribution (1 starting power-up for 10 rounds, 2 for 15 rounds).
  - Draw limiter and overflow detection (`POWERUP_LIMIT_EXCEEDED`).
  - Burn-to-discard resolution handling.
- **Power-Up Handler Registry:**
  - *EMP Jammer* (2-round global lock).
  - *NOPE!* (Counterspell with 5s response window).
  - *Hand Knockout* (1 random card vaporized from each opponent).
  - *The Reverse Card* (Judge forced to pick 2nd funniest).
  - *Steal Your Answer* (Take an opponent's submitted card).
  - *The Nuclear Option* (Burn round & redraw).
  - *Double Down*, *Point Siphon*, *Card Mulligan*, *VIP Pass*.
- **Mutator Rules Engine:**
  - *Defense Attorney*, *People's Court*, *The Traitor*, *The Auction*, *Speedrun* (10s timers), *Apocalypse Mode*.

---

### Phase 5: Real-Time Networking & Room Management
*Goal: Flawless multiplayer synchronization, room matchmaking, and disconnect resilience.*
- **Room Lifecycle:**
  - Room creation with mod checkboxes, round counts, and deck selection.
  - Public lobby listing and Private rooms (4-letter code / password / QR code).
  - Host migration if host leaves.
- **Resilience Engine:**
  - 15-minute reconnect tokens (`reconnectToken`).
  - Spectator-first mid-round rejoin; full participation restored on next round start.
  - AFK Judge safeguards (`Wait for Judge` vs `Assign Random / Rotate`).

---

### Phase 6: Responsive UI & Dual-Display Architecture
*Goal: Seamless play on mobile controllers, laptop screens, or living room TVs.*
- **Display Modes:**
  1. **Mobile Controller (`/play/[roomCode]`):**
     - Hand tray with touch card dragging/swiping.
     - 5-slot power-up tray with glowing status.
     - Haptic vibration feedback on turns/victories.
  2. **Living Room TV Host (`/tv/[roomCode]`):**
     - Massive communal display with 3D table, camera sweeps, timers, and revealed submissions.
  3. **Personal Remote Mode:**
     - Split screen: 45% communal table on top, 55% personal deck and actions below.
- **Custom Deck Studio UI (`/decks`):** Clean interface to write, test, and publish custom card packs.

---

### Phase 7: Kinetic 2.5D Visual "Juice"
*Goal: Turn every action into an explosive arcade event.*
- **Card Physics:** 2.5D CSS3D tilt on hover/touch, holographic foil shimmers on streaks.
- **Card Slams:** Framer Motion impact drops with camera shake and dust particle shockwaves.
- **Card Incineration:** Canvas particle flames that burn discarded cards to ash.
- **Courtroom Gavel:** Dramatic judge reveal animations, spotlight beams, and golden victory stamps (*"CERTIFIED BANGER"*).

---

### Phase 8: Sound & SFX Architecture
*Goal: Hilarious, reactive audio that drives comedic timing.*
- **Sound System (Howler.js):** Multi-channel audio mixer with soundboard triggers.
- **Audio Cue Mapping:**
  - Mechanical: Card slide, hand draw, card slam thud.
  - Destruction: Flame ignition, ash crumble for burned cards.
  - Comedic Stingers: Gavel slam, airhorn, vine boom, tense countdown ticking, victory fanfare.
- **Controls:** Master volume slider, mute toggle, and streamer-safe audio mode.

---

### Phase 9: Stress Testing, Bot Testing & Polishing
*Goal: Ironclad stability under high concurrency and chaotic user behavior.*
- **Chaos Bot Load Testing:** Spawning 12 bot connections per room firing random power-ups to ensure state stability.
- **Network Glitch Simulation:** Testing rapid disconnects, airplane-mode toggles, and socket reconnects.
- **Performance Profiling:** Ensuring 60 FPS animations on mobile devices without thermal throttling.

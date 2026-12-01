# Database Schema & Persistence Specification
**Document:** `docs/DATABASE_SCHEMA.md`  
**Purpose:** Relational data model for user authentication, deck creation, public library management, and match histories.

---

## 1. Schema Overview (Prisma / PostgreSQL Model)

```prisma
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

// -------------------------------------------------------------
// USER & AUTHENTICATION
// -------------------------------------------------------------
model User {
  id           String      @id @default(uuid())
  username     String      @unique
  email        String      @unique
  passwordHash String
  avatarUrl    String?
  createdAt    DateTime    @default(now())
  updatedAt    DateTime    @updatedAt

  decks        Deck[]      // Decks created by this user
  hostedGames  GameMatch[] @relation("HostGames")
  matchHistory MatchPlayer[]
}

// -------------------------------------------------------------
// DECKS & CARDS
// -------------------------------------------------------------
model Deck {
  id          String      @id @default(uuid())
  name        String
  description String?
  isOfficial  Boolean     @default(false)
  isPublic    Boolean     @default(false) // If published to Public Decks Library
  downloads   Int         @default(0)
  authorId    String?
  author      User?       @relation(fields: [authorId], references: [id], onDelete: SetNull)
  createdAt   DateTime    @default(now())
  updatedAt   DateTime    @updatedAt

  blackCards  BlackCard[]
  whiteCards  WhiteCard[]
}

model BlackCard {
  id        String   @id @default(uuid())
  deckId    String
  deck      Deck     @relation(fields: [deckId], references: [id], onDelete: Cascade)
  text      String   // Contains blanks e.g. "I never thought _______ would be so delicious."
  pickCount Int      @default(1)
}

model WhiteCard {
  id        String   @id @default(uuid())
  deckId    String
  deck      Deck     @relation(fields: [deckId], references: [id], onDelete: Cascade)
  text      String
}

// -------------------------------------------------------------
// MATCH & ANALYTICS PERSISTENCE (POST-GAME)
// -------------------------------------------------------------
model GameMatch {
  id           String        @id @default(uuid())
  roomCode     String
  hostUserId   String?
  host         User?         @relation("HostGames", fields: [hostUserId], references: [id], onDelete: SetNull)
  totalRounds  Int
  activeMods   String[]      // JSON string array of active mod IDs
  winningScore Int
  startedAt    DateTime      @default(now())
  endedAt      DateTime?

  players      MatchPlayer[]
}

model MatchPlayer {
  id          String    @id @default(uuid())
  matchId     String
  match       GameMatch @relation(fields: [matchId], references: [id], onDelete: Cascade)
  userId      String?
  user        User?     @relation(fields: [userId], references: [id], onDelete: SetNull)
  playerName  String
  finalScore  Int
  isWinner    Boolean   @default(false)
}
```

---

## 2. Default Seed Decks to Bundle
When the database initializes, **52 official CAH decks** (3,400+ Black and White cards) are pre-populated from the curated dataset derived from `ScrapedData/Cards_Against_Humanity.xlsx`, including:
- Core Base Sets: `deck_us` (Main US Edition), `deck_uk` (UK Edition), `deck_ca` (Canada Edition), `deck_au` (Australia Edition), `deck_intl` (International Edition).
- Major Expansion Boxes: `deck_red` (Red Box), `deck_blue` (Blue Box), `deck_green` (Green Box), `deck_absrd` (Absurd Box).
- Official Mini-Packs & Specials: `deck_pride` (Pride Pack), `deck_90s` (90s Nostalgia), `deck_2000s` (2000s Nostalgia), `deck_coleg` (College Pack), `deck_geek`, `deck_weed`, `deck_scifi`, `deck_food`, `deck_dad`, `deck_holiday_*`, `deck_pax_*`, and more.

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
When the database initializes, standard built-in decks are pre-populated:
1. `deck_base_us`: Classic Base Pack (~500 white, ~100 black cards).
2. `deck_absurd`: Absurd Edition.
3. `deck_college_chaos`: Campus & University Dark Humor.
4. `deck_tech_degenerates`: Coding, tech culture, and startup roasts.

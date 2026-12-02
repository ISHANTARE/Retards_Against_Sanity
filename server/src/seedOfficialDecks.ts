// =============================================================================
// seedOfficialDecks.ts — Loads the 52 official CAH decks into the database.
//
// Used two ways:
//   • `npm run seed` / `npm run db:setup` (prisma/seed.ts) for development.
//   • On every server boot (ensureOfficialDecks), so a host with a wiped disk
//     (Render's free tier) always has the decks without a manual step.
//
// Idempotent: decks are upserted and their cards replaced.
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';

interface OfficialDeckSeed {
  id: string;
  sourceCode: string;
  name: string;
  description: string;
  blackCards: Array<{ text: string; pickCount: number }>;
  whiteCards: string[];
}

/** Works from both src/ (tsx) and dist/ (compiled): both sit next to prisma/. */
const DATA_PATH = path.resolve(__dirname, '../prisma/data/official_decks.json');

function readOfficialDecks(): OfficialDeckSeed[] {
  return JSON.parse(fs.readFileSync(DATA_PATH, 'utf-8'));
}

/** Writes every official deck and its cards. Returns card totals. */
export async function seedOfficialDecks(prisma: PrismaClient) {
  const decks = readOfficialDecks();
  let black = 0;
  let white = 0;

  for (const deck of decks) {
    await prisma.$transaction(async (tx) => {
      await tx.deck.upsert({
        where: { id: deck.id },
        update: { name: deck.name, description: deck.description, isOfficial: true, isPublic: true },
        create: {
          id: deck.id,
          name: deck.name,
          description: deck.description,
          isOfficial: true,
          isPublic: true,
        },
      });

      // Clear and re-insert cards for idempotent re-seeding
      await tx.blackCard.deleteMany({ where: { deckId: deck.id } });
      await tx.whiteCard.deleteMany({ where: { deckId: deck.id } });
      if (deck.blackCards.length > 0) {
        await tx.blackCard.createMany({
          data: deck.blackCards.map((c) => ({ deckId: deck.id, text: c.text, pickCount: c.pickCount })),
        });
      }
      if (deck.whiteCards.length > 0) {
        await tx.whiteCard.createMany({
          data: deck.whiteCards.map((text) => ({ deckId: deck.id, text })),
        });
      }
    });
    black += deck.blackCards.length;
    white += deck.whiteCards.length;
  }

  return { decks: decks.length, black, white };
}

/**
 * Seeds the official decks only if any are missing (fast no-op otherwise).
 * Called before the server starts listening.
 */
export async function ensureOfficialDecks(prisma: PrismaClient): Promise<void> {
  const expected = readOfficialDecks().length;
  const present = await prisma.deck.count({ where: { isOfficial: true } });
  if (present >= expected) return;

  const started = Date.now();
  const totals = await seedOfficialDecks(prisma);
  console.log(
    `🌱 Seeded ${totals.decks} official decks (${totals.black} black, ${totals.white} white) in ${
      Date.now() - started
    } ms`,
  );
}

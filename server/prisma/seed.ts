// =============================================================================
// seed.ts — Official Card Deck Seeder
//
// Populates all 52 official CAH decks (663 Black Cards + 2,685 White Cards)
// exported from ScrapedData/Cards_Against_Humanity.xlsx into official_decks.json.
// Decks contain strictly Black Cards and White Cards (no power-ups).
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

interface OfficialDeckSeed {
  id: string;
  sourceCode: string;
  name: string;
  description: string;
  blackCards: Array<{ text: string; pickCount: number }>;
  whiteCards: string[];
}

async function main() {
  const dataPath = path.join(__dirname, 'data', 'official_decks.json');
  const raw = fs.readFileSync(dataPath, 'utf-8');
  const officialDecks: OfficialDeckSeed[] = JSON.parse(raw);

  console.log(`🌱 Seeding database with ${officialDecks.length} official CAH decks...`);

  // Remove old placeholder test deck if it exists from earlier dev runs
  await prisma.deck.deleteMany({
    where: { id: 'deck_starter_test' },
  });

  let totalBlack = 0;
  let totalWhite = 0;

  for (const deckData of officialDecks) {
    await prisma.$transaction(async (tx) => {
      await tx.deck.upsert({
        where: { id: deckData.id },
        update: {
          name: deckData.name,
          description: deckData.description,
          isOfficial: true,
          isPublic: true,
        },
        create: {
          id: deckData.id,
          name: deckData.name,
          description: deckData.description,
          isOfficial: true,
          isPublic: true,
        },
      });

      // Clear and re-insert cards for idempotent re-seeding
      await tx.blackCard.deleteMany({ where: { deckId: deckData.id } });
      await tx.whiteCard.deleteMany({ where: { deckId: deckData.id } });

      if (deckData.blackCards.length > 0) {
        await tx.blackCard.createMany({
          data: deckData.blackCards.map((card) => ({
            deckId: deckData.id,
            text: card.text,
            pickCount: card.pickCount,
          })),
        });
      }

      if (deckData.whiteCards.length > 0) {
        await tx.whiteCard.createMany({
          data: deckData.whiteCards.map((text) => ({
            deckId: deckData.id,
            text,
          })),
        });
      }
    });

    totalBlack += deckData.blackCards.length;
    totalWhite += deckData.whiteCards.length;
  }

  console.log(
    `✅ Seeded ${officialDecks.length} official decks (${totalBlack} Black Cards, ${totalWhite} White Cards)!`,
  );
}

main()
  .catch((e) => {
    console.error('❌ Seeding failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

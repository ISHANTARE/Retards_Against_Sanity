// =============================================================================
// seed.ts — Official Card Deck Seeder (development entry point)
//
// Populates all 52 official CAH decks (663 Black Cards + 2,685 White Cards)
// from prisma/data/official_decks.json (exported from
// ScrapedData/Cards_Against_Humanity.xlsx). The logic lives in
// src/seedOfficialDecks.ts, which the server also runs on boot.
// =============================================================================

import { PrismaClient } from '@prisma/client';
import { seedOfficialDecks } from '../src/seedOfficialDecks';

const prisma = new PrismaClient();

async function main() {
  // Remove old placeholder test deck if it exists from earlier dev runs
  await prisma.deck.deleteMany({ where: { id: 'deck_starter_test' } });

  const totals = await seedOfficialDecks(prisma);
  console.log(
    `✅ Seeded ${totals.decks} official decks (${totals.black} Black Cards, ${totals.white} White Cards)!`,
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

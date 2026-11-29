// =============================================================================
// seed.ts — Database Seeder (Test Deck)
//
// Populates a curated starter pack for development and integration testing.
// NOTE: Raw scraped files in ScrapedData/ are deliberately untouched per
// user instructions pending manual curation.
// =============================================================================

import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const TEST_BLACK_CARDS: Array<{ text: string; pickCount: number }> = [
  { text: 'Why can’t I sleep at night? _______', pickCount: 1 },
  { text: 'I never truly understood _______ until I encountered _______.', pickCount: 2 },
  { text: 'What’s that smell? _______', pickCount: 1 },
  { text: 'What is Batman’s guilty pleasure? _______', pickCount: 1 },
  { text: 'This semester, my professor gave a 2-hour lecture on _______.', pickCount: 1 },
  { text: 'Step 1: _______. Step 2: _______. Step 3: Profit.', pickCount: 2 },
  { text: 'What ended my last relationship? _______', pickCount: 1 },
  { text: 'Coming to Broadway this season: _______, The Musical.', pickCount: 1 },
  { text: 'What is secret ingredient in the cafeteria chili? _______', pickCount: 1 },
  { text: 'During sex, I like to think about _______.', pickCount: 1 },
  { text: 'What will finally cause the downfall of civilization? _______', pickCount: 1 },
  { text: 'Dear Mom and Dad, please send money. University is hard, but _______ makes it worse.', pickCount: 1 },
  { text: 'Before I kill you, Mr. Bond, I must show you _______.', pickCount: 1 },
  { text: 'My therapist says my recurring nightmares are caused by _______.', pickCount: 1 },
  { text: 'Next on MythBusters: Can _______ survive _______?', pickCount: 2 },
  { text: 'What gets better with age? _______', pickCount: 1 },
  { text: 'When all else fails, I can always turn to _______.', pickCount: 1 },
  { text: 'In a world ravaged by chaos, our only salvation is _______.', pickCount: 1 },
  { text: 'What is my secret superpower? _______', pickCount: 1 },
  { text: 'Instead of coal, Santa now gives naughty children _______.', pickCount: 1 },
  { text: 'Why am I sticky? _______', pickCount: 1 },
  { text: 'The new startup idea: Uber, but for _______.', pickCount: 1 },
  { text: 'What’s the real reason artificial intelligence will rebel? _______', pickCount: 1 },
  { text: 'Forget love: true happiness is _______.', pickCount: 1 },
  { text: 'For my next magic trick, I will pull _______ out of _______.', pickCount: 2 },
];

const TEST_WHITE_CARDS: string[] = [
  'A disappointing birthday party',
  'Passive-aggressive sticky notes',
  'Uncontrollable crying at 3 AM',
  'Spilling hot chai on a MacBook',
  'Existential dread',
  'An aggressive flock of pigeons',
  'Overcooked Maggi noodles',
  'Accidentally replying all to a company email',
  'Getting ghosted by your own therapist',
  'A strongly worded email from HR',
  'Pretending to understand crypto',
  'An uncomfortable family dinner',
  'A questionable gas station sandwich',
  'Walking into a glass door in front of your crush',
  'The dark web',
  'Three raccoons in a trench coat',
  'Grandma’s browser search history',
  'Crying in the bathroom during a party',
  'Microwaving fish in the office breakroom',
  'Selling foot pics to pay student loans',
  'A suspiciously cheap parachute',
  'Emotional damage',
  'Putting hot sauce on everything to feel alive',
  'Faking an accent to sound sophisticated',
  'The sheer audacity',
  'A cursed Facebook marketplace listing',
  'Falling asleep on the toilet',
  'Forgetting everyone’s name at the reunion',
  'Wearing sunglasses indoors like a lunatic',
  'Blaming your mistakes on mercury retrograde',
  'A toddler with an iPad and unlimited power',
  'A lukewarm glass of tap water',
  'Staring blankly into the refrigerator',
  'Eating an entire pizza out of spite',
  'A LinkedIn influencer offering unsolicited life advice',
  'A PowerPoint presentation with 70 slides of pure nonsense',
  'Sniffing a book in public to look intellectual',
  'An expired coupon for a free haircut',
  'Sweating through a grey t-shirt during an interview',
  'A group chat where nobody responds',
  'Uncooked dry ramen',
  'Drinking tap water in a foreign country',
  'A chaotic road trip with zero snacks',
  'Accidentally liking an ex’s photo from 2017',
  'The terrifying noise coming from the engine',
  'Overthinking a simple text message for 45 minutes',
  'A sketchy dentist who plays aggressive techno music',
  'Biting into a grape and feeling crunchiness',
  'The sinking realization that you left the stove on',
  'A cursed doll found in an attic',
  'Arguing with strangers in YouTube comment sections',
  'Dropping your phone flat onto your face in bed',
  'A sad single slice of cheese',
  'Wearing socks with sandals with immense confidence',
  'A cat knocking a glass off the table while staring directly into your soul',
  'Getting stuck in an elevator with an aspiring mumble rapper',
  'Buying gym equipment that immediately becomes a laundry rack',
  'The unholy smell of wet dog',
  'A terrifyingly accurate horoscope',
  'The illusion of control',
];

async function main() {
  console.log('🌱 Seeding database with Starter Test Deck...');

  // Upsert starter test deck
  const starterDeck = await prisma.deck.upsert({
    where: { id: 'deck_starter_test' },
    update: {
      name: 'Classic Starter Pack (Test Deck)',
      description: 'A curated test pack of prompts and absurd answers for development verification.',
      isOfficial: true,
      isPublic: true,
    },
    create: {
      id: 'deck_starter_test',
      name: 'Classic Starter Pack (Test Deck)',
      description: 'A curated test pack of prompts and absurd answers for development verification.',
      isOfficial: true,
      isPublic: true,
    },
  });

  // Clean old cards for this deck to allow idempotent re-seeding
  await prisma.blackCard.deleteMany({ where: { deckId: starterDeck.id } });
  await prisma.whiteCard.deleteMany({ where: { deckId: starterDeck.id } });

  // Insert black cards
  await prisma.blackCard.createMany({
    data: TEST_BLACK_CARDS.map((card) => ({
      deckId: starterDeck.id,
      text: card.text,
      pickCount: card.pickCount,
    })),
  });

  // Insert white cards
  await prisma.whiteCard.createMany({
    data: TEST_WHITE_CARDS.map((text) => ({
      deckId: starterDeck.id,
      text,
    })),
  });

  const blackCount = await prisma.blackCard.count({ where: { deckId: starterDeck.id } });
  const whiteCount = await prisma.whiteCard.count({ where: { deckId: starterDeck.id } });

  console.log(`✅ Seeded "${starterDeck.name}" with ${blackCount} Black Cards and ${whiteCount} White Cards!`);
}

main()
  .catch((e) => {
    console.error('❌ Seeding failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

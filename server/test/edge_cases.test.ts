// =============================================================================
// edge_cases.test.ts — Comprehensive Phase 1 & 2 Verification & Edge Case Suite
// =============================================================================

import assert from 'node:assert';
import http from 'node:http';
import { io as ClientSocket } from 'socket.io-client';
import express from 'express';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import {
  GAME_DEFAULTS,
  getStartingPowerUpCount,
  POWERUP_REGISTRY,
  MOD_REGISTRY,
  EVENT_CARD_REGISTRY,
  CHARACTER_CARD_REGISTRY,
  GamePhase,
  PowerUpType,
  GameMod,
  EventCardType,
  CharacterCardType,
} from '@ras/shared';
import { prisma } from '../src/db';
import { detectPickCount } from '../src/services/deckService';
import { decksRouter } from '../src/routes/decks';

const PORT = 3099;
const HOST = '127.0.0.1';
const BASE_URL = `http://${HOST}:${PORT}`;

// Helper: Make HTTP request to test server
function request(
  method: string,
  path: string,
  body?: any,
): Promise<{ status: number; data: any; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE_URL);
    const postData = body ? JSON.stringify(body) : undefined;

    const req = http.request(
      url,
      {
        method,
        headers: {
          ...(postData
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(postData),
              }
            : {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          let parsed = raw;
          try {
            parsed = JSON.parse(raw);
          } catch {}
          resolve({
            status: res.statusCode || 500,
            data: parsed,
            headers: res.headers,
          });
        });
      },
    );

    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

interface TestResult {
  category: string;
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

async function test(category: string, name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ category, name, passed: true });
    console.log(`  ✓ [${category}] ${name}`);
  } catch (err: any) {
    results.push({ category, name, passed: false, error: err.message || String(err) });
    console.error(`  ✗ [${category}] ${name}`);
    console.error(`    -> Error: ${err.message || err}`);
  }
}

async function runAllTests() {
  console.log('\n============================================================');
  console.log('🧪 RUNNING COMPREHENSIVE PHASE 1 & 2 EDGE-CASE TEST SUITE');
  console.log('============================================================\n');

  // ───────────────────────────────────────────────────────────────────────────
  // SETUP TEST SERVER
  // ───────────────────────────────────────────────────────────────────────────
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      activeRooms: 0,
      version: '0.1.0',
      uptime: Math.floor(process.uptime()),
    });
  });

  app.use('/api/decks', decksRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, { cors: { origin: '*' } });

  let connectedSockets = 0;
  io.on('connection', (s) => {
    connectedSockets++;
    s.on('disconnect', () => {
      connectedSockets--;
    });
  });

  await new Promise<void>((resolve) => httpServer.listen(PORT, HOST, () => resolve()));
  console.log(`🚀 Test server listening at ${BASE_URL}\n`);

  // ───────────────────────────────────────────────────────────────────────────
  // CATEGORY 1: SHARED CONSTANTS & REGISTRIES
  // ───────────────────────────────────────────────────────────────────────────
  console.log('📦 Category 1: Shared Constants & Registries');

  await test('Shared', 'GAME_DEFAULTS has expected baseline values', () => {
    assert.strictEqual(GAME_DEFAULTS.HAND_SIZE, 7);
    assert.strictEqual(GAME_DEFAULTS.MAX_POWERUPS, 5);
    assert.strictEqual(GAME_DEFAULTS.ROOM_CODE_LENGTH, 4);
    assert.strictEqual(GAME_DEFAULTS.DEFAULT_TURN_TIMER, 45);
    assert.strictEqual(GAME_DEFAULTS.DEFAULT_DEFENSE_TIMER, 60);
    assert.strictEqual(GAME_DEFAULTS.SIDE_DECK_COST, 1);
    assert.strictEqual(GAME_DEFAULTS.PEOPLES_COURT_THRESHOLD, 0.66);
  });

  await test('Shared', 'getStartingPowerUpCount calculates scaled powerups correctly', () => {
    // Owner rule (2 Dec 2026): <5 rounds → 0, 5–10 → 1, 11+ → 2
    assert.strictEqual(getStartingPowerUpCount(0), 0);
    assert.strictEqual(getStartingPowerUpCount(4), 0);
    assert.strictEqual(getStartingPowerUpCount(5), 1);
    assert.strictEqual(getStartingPowerUpCount(10), 1);
    assert.strictEqual(getStartingPowerUpCount(11), 2);
    assert.strictEqual(getStartingPowerUpCount(15), 2);
    assert.strictEqual(getStartingPowerUpCount(50), 2);
  });

  await test('Shared', 'POWERUP_REGISTRY contains all 14 power-ups grouped into MODIFIER/CHAOS/PUNISHMENT', () => {
    const keys = Object.keys(POWERUP_REGISTRY) as PowerUpType[];
    assert.strictEqual(keys.length, 14);
    const groups = new Set<string>();
    for (const key of keys) {
      const def = POWERUP_REGISTRY[key];
      assert.ok(def.name && def.name.length > 0, `${key} missing name`);
      assert.ok(def.emoji && def.emoji.length > 0, `${key} missing emoji`);
      assert.ok(def.animationCue && def.animationCue.length > 0, `${key} missing animationCue`);
      assert.ok(def.audioCue && def.audioCue.length > 0, `${key} missing audioCue`);
      assert.ok(def.timing, `${key} missing timing`);
      assert.ok(['MODIFIER', 'CHAOS', 'PUNISHMENT'].includes(def.group), `${key} invalid group`);
      groups.add(def.group);
    }
    assert.strictEqual(groups.size, 3);
  });

  await test('Shared', 'MOD_REGISTRY contains all 19 mods (incl. SIDE_DECK) across ADDON_CARD, SPICE_MOD, and GAME_MODE', () => {
    const keys = Object.keys(MOD_REGISTRY) as GameMod[];
    assert.strictEqual(keys.length, 19);
    const tiers = new Set<string>();
    for (const key of keys) {
      const def = MOD_REGISTRY[key];
      assert.ok(def.name && def.name.length > 0, `${key} missing name`);
      assert.ok(def.description && def.description.length > 0, `${key} missing description`);
      assert.ok(Array.isArray(def.affectedPhases) && def.affectedPhases.length > 0);
      assert.ok(['ADDON_CARD', 'SPICE_MOD', 'GAME_MODE'].includes(def.tier));
      tiers.add(def.tier);
    }
    assert.strictEqual(tiers.size, 3);
  });

  await test('Shared', 'EVENT_CARD_REGISTRY and CHARACTER_CARD_REGISTRY are populated', () => {
    const eventKeys = Object.keys(EVENT_CARD_REGISTRY) as EventCardType[];
    assert.strictEqual(eventKeys.length, 5);
    const charKeys = Object.keys(CHARACTER_CARD_REGISTRY) as CharacterCardType[];
    assert.strictEqual(charKeys.length, 8);
    assert.ok(charKeys.some((k) => CHARACTER_CARD_REGISTRY[k].roleTarget === 'JUDGE'));
    assert.ok(charKeys.some((k) => CHARACTER_CARD_REGISTRY[k].roleTarget === 'PLAYER'));
  });

  // ───────────────────────────────────────────────────────────────────────────
  // CATEGORY 2: PICK COUNT DETECTION LOGIC
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n🔍 Category 2: Pick Count Detection Logic');

  await test('PickCount', 'Detects single blank prompts', () => {
    assert.strictEqual(detectPickCount('Why did the chicken cross the road? _______'), 1);
  });

  await test('PickCount', 'Detects zero-blank prompt and defaults to 1', () => {
    assert.strictEqual(detectPickCount('What is that awful smell?'), 1);
  });

  await test('PickCount', 'Detects two blanks accurately', () => {
    assert.strictEqual(detectPickCount('Step 1: _______. Step 2: _______. Profit.'), 2);
  });

  await test('PickCount', 'Detects three blanks accurately', () => {
    assert.strictEqual(detectPickCount('Three things: _______, _______, and _______.'), 3);
  });

  await test('PickCount', 'Ignores short underscores like _ or __ and requires 3+ underscores', () => {
    assert.strictEqual(detectPickCount('This is a variable_name in a file__test.'), 1);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // CATEGORY 3: DATABASE & SEED INTEGRITY
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n🗄️ Category 3: Database & Seed Integrity');

  await test('Database', 'All 52 official CAH decks are seeded with expected flagship card counts', async () => {
    const officialCount = await prisma.deck.count({ where: { isOfficial: true } });
    assert.strictEqual(officialCount, 52);

    const usDeck = await prisma.deck.findUnique({
      where: { id: 'deck_us' },
      include: { _count: { select: { blackCards: true, whiteCards: true } } },
    });
    assert.ok(usDeck, 'deck_us does not exist in DB');
    assert.strictEqual(usDeck.isOfficial, true);
    assert.strictEqual(usDeck.isPublic, true);
    assert.strictEqual(usDeck._count.blackCards, 104);
    assert.strictEqual(usDeck._count.whiteCards, 536);

    const blueDeck = await prisma.deck.findUnique({
      where: { id: 'deck_blue' },
      include: { _count: { select: { blackCards: true, whiteCards: true } } },
    });
    assert.ok(blueDeck);
    assert.strictEqual(blueDeck._count.blackCards, 70);
    assert.strictEqual(blueDeck._count.whiteCards, 220);

    const absrdDeck = await prisma.deck.findUnique({
      where: { id: 'deck_absrd' },
      include: { _count: { select: { blackCards: true, whiteCards: true } } },
    });
    assert.ok(absrdDeck);
    assert.strictEqual(absrdDeck._count.blackCards, 45);
    assert.strictEqual(absrdDeck._count.whiteCards, 254);

    const prideDeck = await prisma.deck.findUnique({
      where: { id: 'deck_pride' },
      include: { _count: { select: { blackCards: true, whiteCards: true } } },
    });
    assert.ok(prideDeck);
    assert.strictEqual(prideDeck._count.blackCards, 5);
    assert.strictEqual(prideDeck._count.whiteCards, 25);
  });

  await test('Database', 'Every seeded black card across all official decks has valid text and pickCount >= 1', async () => {
    const blackCards = await prisma.blackCard.findMany({
      where: { deck: { isOfficial: true } },
    });
    assert.strictEqual(blackCards.length, 663);
    for (const card of blackCards) {
      assert.ok(card.text.length > 0, 'Black card text must not be empty');
      assert.ok(card.pickCount >= 1, `Invalid pickCount ${card.pickCount}`);
    }
  });

  await test('Database', 'Every seeded white card across all official decks has valid text', async () => {
    const whiteCards = await prisma.whiteCard.findMany({
      where: { deck: { isOfficial: true } },
    });
    assert.strictEqual(whiteCards.length, 2685);
    for (const card of whiteCards) {
      assert.ok(card.text.length > 0, 'White card text must not be empty');
    }
  });

  // ───────────────────────────────────────────────────────────────────────────
  // CATEGORY 4: SERVER HEALTH & SOCKET.IO
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n🌐 Category 4: Server Health & Socket.io Handshake');

  await test('Server', 'GET /health returns 200 with proper cold-start schema', async () => {
    const res = await request('GET', '/health');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.status, 'ok');
    assert.strictEqual(res.data.version, '0.1.0');
    assert.strictEqual(typeof res.data.uptime, 'number');
    assert.strictEqual(res.data.activeRooms, 0);
  });

  await test('Server', 'GET /non-existent-route returns 404 JSON', async () => {
    const res = await request('GET', '/random-unknown-endpoint');
    assert.strictEqual(res.status, 404);
    assert.strictEqual(res.data.error, 'Not found');
  });

  await test('Socket.io', 'Client successfully completes WebSocket handshake and receives socket ID', async () => {
    const client = ClientSocket(BASE_URL, { reconnection: false });
    await new Promise<void>((resolve, reject) => {
      client.on('connect', () => {
        assert.ok(client.id && client.id.length > 0);
        client.disconnect();
        resolve();
      });
      client.on('connect_error', reject);
    });
  });

  await test('Socket.io', 'Multiple simultaneous clients connect and track count properly', async () => {
    const c1 = ClientSocket(BASE_URL);
    const c2 = ClientSocket(BASE_URL);
    const c3 = ClientSocket(BASE_URL);

    await Promise.all([
      new Promise((res) => c1.on('connect', res)),
      new Promise((res) => c2.on('connect', res)),
      new Promise((res) => c3.on('connect', res)),
    ]);

    assert.strictEqual(connectedSockets, 3);

    c1.disconnect();
    c2.disconnect();
    c3.disconnect();

    await new Promise((res) => setTimeout(res, 150));
    assert.strictEqual(connectedSockets, 0);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // CATEGORY 5: DECK REST API — HAPPY PATHS
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n🃏 Category 5: Deck REST API — Happy Paths');

  await test('DeckAPI', 'GET /api/decks returns array of public decks matching DeckInfo schema', async () => {
    const res = await request('GET', '/api/decks');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.success, true);
    assert.ok(Array.isArray(res.data.decks));
    assert.ok(res.data.decks.length >= 52);

    const usDeck = res.data.decks.find((d: any) => d.id === 'deck_us');
    assert.ok(usDeck, 'deck_us not returned in list');
    assert.strictEqual(usDeck.name, 'Main Deck (US Edition)');
    assert.strictEqual(usDeck.isOfficial, true);
    assert.strictEqual(usDeck.isPublic, true);
    assert.strictEqual(usDeck.blackCardCount, 104);
    assert.strictEqual(usDeck.whiteCardCount, 536);
  });

  await test('DeckAPI', 'GET /api/decks?search=Absurd filters official/community decks cleanly', async () => {
    const res = await request('GET', '/api/decks?search=Absurd');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.success, true);
    assert.ok(res.data.decks.some((d: any) => d.id === 'deck_absrd'));
    assert.ok(res.data.decks.length < 10);
  });

  await test('DeckAPI', 'GET /api/decks/deck_us returns full deck with all cards', async () => {
    const res = await request('GET', '/api/decks/deck_us');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.success, true);
    assert.strictEqual(res.data.deck.id, 'deck_us');
    assert.strictEqual(res.data.deck.blackCards.length, 104);
    assert.strictEqual(res.data.deck.whiteCards.length, 536);
  });

  let createdCustomDeckId = '';

  await test('DeckAPI', 'POST /api/decks creates custom deck with auto-detected pick counts', async () => {
    const payload = {
      name: 'Automated Test Expansion',
      description: 'Deck with custom prompts',
      isPublic: false,
      blackCards: [
        { text: 'Single blank: _______' },
        { text: 'Double blank: _______ and _______' },
        { text: 'Triple blank: _______, _______, and _______' },
        { text: 'Explicit override blank: _______', pickCount: 2 },
      ],
      whiteCards: ['Answer 1', 'Answer 2', 'Answer 3'],
    };

    const res = await request('POST', '/api/decks', payload);
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.data.success, true);
    assert.ok(res.data.deck.id);
    assert.strictEqual(res.data.deck.name, 'Automated Test Expansion');
    assert.strictEqual(res.data.deck.isPublic, false);
    assert.strictEqual(res.data.deck.isOfficial, false);
    assert.strictEqual(res.data.deck._count.blackCards, 4);
    assert.strictEqual(res.data.deck._count.whiteCards, 3);

    createdCustomDeckId = res.data.deck.id;

    // Verify pick counts were saved accurately
    const fetched = await prisma.deck.findUnique({
      where: { id: createdCustomDeckId },
      include: { blackCards: true },
    });
    assert.ok(fetched);
    const bCards = fetched.blackCards;
    assert.strictEqual(bCards.find((b) => b.text.includes('Single'))?.pickCount, 1);
    assert.strictEqual(bCards.find((b) => b.text.includes('Double'))?.pickCount, 2);
    assert.strictEqual(bCards.find((b) => b.text.includes('Triple'))?.pickCount, 3);
    assert.strictEqual(bCards.find((b) => b.text.includes('Explicit'))?.pickCount, 2);
  });

  await test('DeckAPI', 'POST /api/decks/:id/publish turns private deck public', async () => {
    // Before publishing, verify it is NOT in public decks list
    const beforeList = await request('GET', '/api/decks');
    assert.strictEqual(
      beforeList.data.decks.some((d: any) => d.id === createdCustomDeckId),
      false,
    );

    // Publish
    const res = await request('POST', `/api/decks/${createdCustomDeckId}/publish`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.success, true);
    assert.strictEqual(res.data.deck.isPublic, true);

    // After publishing, verify it NOW appears in public decks list
    const afterList = await request('GET', '/api/decks');
    assert.strictEqual(
      afterList.data.decks.some((d: any) => d.id === createdCustomDeckId),
      true,
    );
  });

  await test('DeckAPI', 'PUT /api/decks/:id updates custom deck cards and metadata', async () => {
    const res = await request('PUT', `/api/decks/${createdCustomDeckId}`, {
      name: 'Updated Custom Expansion',
      blackCards: [{ text: 'Updated prompt _______' }],
      whiteCards: ['Updated Answer 1', 'Updated Answer 2'],
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.success, true);
    assert.strictEqual(res.data.deck.name, 'Updated Custom Expansion');
    assert.strictEqual(res.data.deck._count.blackCards, 1);
    assert.strictEqual(res.data.deck._count.whiteCards, 2);
  });

  await test('DeckAPI', 'DELETE /api/decks/:id deletes custom deck AND cascades card deletion', async () => {
    // Delete
    const res = await request('DELETE', `/api/decks/${createdCustomDeckId}`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.success, true);

    // Verify deck is gone
    const deckInDb = await prisma.deck.findUnique({ where: { id: createdCustomDeckId } });
    assert.strictEqual(deckInDb, null);

    // Verify cascade: cards associated with this deck are also gone
    const remainingBlackCards = await prisma.blackCard.count({
      where: { deckId: createdCustomDeckId },
    });
    const remainingWhiteCards = await prisma.whiteCard.count({
      where: { deckId: createdCustomDeckId },
    });
    assert.strictEqual(remainingBlackCards, 0);
    assert.strictEqual(remainingWhiteCards, 0);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // CATEGORY 6: DECK REST API — EDGE CASES & VALIDATION REJECTIONS
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n🛡️ Category 6: Deck REST API — Edge Cases & Rejections');

  await test('EdgeCase', 'POST /api/decks rejects empty body with 400', async () => {
    const res = await request('POST', '/api/decks', {});
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.data.success, false);
    assert.ok(res.data.error.includes('name'));
  });

  await test('EdgeCase', 'POST /api/decks rejects missing or whitespace name with 400', async () => {
    const res = await request('POST', '/api/decks', {
      name: '     ',
      blackCards: [{ text: 'Prompt _______' }],
      whiteCards: ['Answer'],
    });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.data.success, false);
  });

  await test('EdgeCase', 'POST /api/decks rejects non-array blackCards with 400', async () => {
    const res = await request('POST', '/api/decks', {
      name: 'Valid Name',
      blackCards: 'not an array',
      whiteCards: ['Answer'],
    });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.data.success, false);
  });

  await test('EdgeCase', 'POST /api/decks rejects non-array whiteCards with 400', async () => {
    const res = await request('POST', '/api/decks', {
      name: 'Valid Name',
      blackCards: [{ text: 'Prompt _______' }],
      whiteCards: 12345,
    });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.data.success, false);
  });

  await test('EdgeCase', 'POST /api/decks rejects deck with 0 black cards AND 0 white cards with 400', async () => {
    const res = await request('POST', '/api/decks', {
      name: 'Empty Deck',
      blackCards: [],
      whiteCards: [],
    });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.data.success, false);
  });

  await test('EdgeCase', 'POST /api/decks allows prompt-only deck (0 white cards)', async () => {
    const res = await request('POST', '/api/decks', {
      name: 'Black Cards Only Expansion',
      blackCards: [{ text: 'Just a prompt _______' }],
      whiteCards: [],
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.data.deck._count.blackCards, 1);
    assert.strictEqual(res.data.deck._count.whiteCards, 0);

    // Clean up
    await prisma.deck.delete({ where: { id: res.data.deck.id } });
  });

  await test('EdgeCase', 'POST /api/decks allows answer-only deck (0 black cards)', async () => {
    const res = await request('POST', '/api/decks', {
      name: 'White Cards Only Expansion',
      blackCards: [],
      whiteCards: ['Just an answer'],
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.data.deck._count.blackCards, 0);
    assert.strictEqual(res.data.deck._count.whiteCards, 1);

    // Clean up
    await prisma.deck.delete({ where: { id: res.data.deck.id } });
  });

  await test('EdgeCase', 'GET /api/decks/:id returns 404 for non-existent deck ID', async () => {
    const res = await request('GET', '/api/decks/non_existent_uuid_12345');
    assert.strictEqual(res.status, 404);
    assert.strictEqual(res.data.success, false);
    assert.strictEqual(res.data.error, 'Deck not found');
  });

  await test('EdgeCase', 'POST /api/decks/:id/publish returns 404 for non-existent deck ID', async () => {
    const res = await request('POST', '/api/decks/non_existent_uuid_12345/publish');
    assert.strictEqual(res.status, 404);
    assert.strictEqual(res.data.success, false);
    assert.strictEqual(res.data.error, 'Deck not found');
  });

  await test('EdgeCase', 'DELETE /api/decks/:id returns 400 for non-existent deck ID', async () => {
    const res = await request('DELETE', '/api/decks/non_existent_uuid_12345');
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.data.success, false);
  });

  await test('EdgeCase', 'POST /api/decks rejects customPowerups/powerUps because decks contain strictly Black & White cards', async () => {
    const res = await request('POST', '/api/decks', {
      name: 'Invalid Powerup Deck',
      blackCards: [{ text: 'Prompt _______' }],
      whiteCards: ['Answer'],
      customPowerups: ['NUCLEAR_OPTION'],
    });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.data.success, false);
  });

  await test('EdgeCase', 'PUT /api/decks/:id strictly rejects modifying official deck with 400', async () => {
    const res = await request('PUT', '/api/decks/deck_us', {
      name: 'Hacked Official Deck',
    });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.data.success, false);
  });

  await test('EdgeCase', 'DELETE /api/decks/:id strictly rejects deleting official deck with 400', async () => {
    const res = await request('DELETE', '/api/decks/deck_us');
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.data.success, false);

    // Confirm deck is STILL in database untouched
    const deck = await prisma.deck.findUnique({ where: { id: 'deck_us' } });
    assert.ok(deck, 'Official deck was deleted despite safeguard!');
  });

  // ───────────────────────────────────────────────────────────────────────────
  // SHUT DOWN TEST SERVER
  // ───────────────────────────────────────────────────────────────────────────
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  await prisma.$disconnect();

  console.log('\n============================================================');
  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`📊 TEST SUITE SUMMARY: ${passed} PASSED, ${failed} FAILED (TOTAL: ${results.length})`);
  console.log('============================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runAllTests().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});

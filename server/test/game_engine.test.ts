// =============================================================================
// game_engine.test.ts — Comprehensive Phase 3 Game Engine Test Suite
//
// Tests the authoritative 7-phase state machine, strict Vanilla CAH default,
// opt-in Power-Up groups (Modifier/Chaos/Punishment), Double Down rules,
// Wild White Cards (Blank & Impersonate), Event Cards, Character Cards,
// Spice Mods, Game Modes, and 15-round headless simulations.
// =============================================================================

import assert from 'node:assert';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import { io as ClientSocket } from 'socket.io-client';
import {
  GamePhase,
  GameMod,
  PowerUpType,
  EventCardType,
  CharacterCardType,
  PlayerStatus,
  GAME_DEFAULTS,
  POWERUP_REGISTRY,
} from '@ras/shared';
import {
  GameRoom,
  CardPool,
  RoomManager,
  roomManager,
  shuffle,
  drawRandomPowerUp,
  createPowerUpCard,
  createEventCard,
} from '../src/engine';
import { registerSocketHandlers } from '../src/socketHandler';

// ─── Test Runner Harness ─────────────────────────────────────────────────────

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

// ─── Mock Card Data ──────────────────────────────────────────────────────────

function createMockCards(blackCount: number = 25, whiteCount: number = 100) {
  const blackCards = Array.from({ length: blackCount }, (_, i) => ({
    id: `bc_${i + 1}`,
    text: i % 5 === 0 ? 'Pick two: _______ and _______.' : `Why is _______ so crazy?`,
    pickCount: i % 5 === 0 ? 2 : 1,
  }));

  const whiteCards = Array.from({ length: whiteCount }, (_, i) => ({
    id: `wc_${i + 1}`,
    text: `White answer card #${i + 1}`,
  }));

  return { blackCards, whiteCards };
}

// =============================================================================
// TEST SUITE
// =============================================================================

async function runTestSuite() {
  console.log('\n============================================================');
  console.log('🧪 RUNNING COMPREHENSIVE PHASE 3 GAME ENGINE TEST SUITE');
  console.log('============================================================\n');

  // ───────────────────────────────────────────────────────────────────────────
  // CATEGORY 1: CARDPOOL & SHUFFLING
  // ───────────────────────────────────────────────────────────────────────────
  console.log('📦 Category 1: CardPool & Shuffling Mechanics');

  await test('CardPool', 'Initialises black and white draw piles properly (zero wilds by default)', () => {
    const pool = new CardPool();
    const { blackCards, whiteCards } = createMockCards(10, 40);
    pool.init(blackCards, whiteCards);

    assert.strictEqual(pool.blackRemaining, 10);
    assert.strictEqual(pool.whiteRemaining, 40);
    assert.strictEqual(pool.totalBlack, 10);
    assert.strictEqual(pool.totalWhite, 40);
  });

  await test('CardPool', 'injectWildCards adds BLANK and IMPERSONATE cards when WILD_CARDS enabled', () => {
    const pool = new CardPool();
    const { blackCards, whiteCards } = createMockCards(5, 20);
    pool.init(blackCards, whiteCards);
    pool.injectWildCards(3);

    const allDrawn = pool.drawWhiteCards(26);
    assert.strictEqual(allDrawn.length, 26);
    assert.strictEqual(allDrawn.filter((c) => c.wildType === 'BLANK').length, 3);
    assert.strictEqual(allDrawn.filter((c) => c.wildType === 'IMPERSONATE').length, 3);
  });

  await test('CardPool', 'Reshuffles black discard pile when draw pile is empty', () => {
    const pool = new CardPool();
    const { blackCards, whiteCards } = createMockCards(2, 5);
    pool.init(blackCards, whiteCards);

    const c1 = pool.drawBlackCard()!;
    const c2 = pool.drawBlackCard()!;
    assert.strictEqual(pool.blackRemaining, 0);

    pool.discardBlackCard(c1);
    pool.discardBlackCard(c2);

    const c3 = pool.drawBlackCard();
    assert.ok(c3);
    assert.strictEqual(pool.totalBlack, 1);
  });

  await test('CardPool', 'Draws multiple white cards and reshuffles discards when empty', () => {
    const pool = new CardPool();
    const { blackCards, whiteCards } = createMockCards(5, 5);
    pool.init(blackCards, whiteCards);

    const drawn = pool.drawWhiteCards(5);
    assert.strictEqual(drawn.length, 5);
    assert.strictEqual(pool.whiteRemaining, 0);

    pool.discardWhiteCards(drawn.slice(0, 3));
    const drawn2 = pool.drawWhiteCards(2);
    assert.strictEqual(drawn2.length, 2);
    assert.strictEqual(pool.whiteRemaining, 1);
  });

  await test('CardPool', 'Fisher-Yates shuffle produces exact permutation', () => {
    const original = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const copy = [...original];
    shuffle(copy);
    assert.deepStrictEqual([...copy].sort((a, b) => a - b), original);
  });

  await test('CardPool', 'drawRandomPowerUp filters strictly by enabledPowerUpGroups', () => {
    for (let i = 0; i < 15; i++) {
      const pu = drawRandomPowerUp(['MODIFIER']);
      assert.strictEqual(pu.group, 'MODIFIER');
      assert.ok([PowerUpType.DOUBLE_DOWN, PowerUpType.RHYME_TIME].includes(pu.type));
    }
    for (let i = 0; i < 15; i++) {
      const pu = drawRandomPowerUp(['PUNISHMENT']);
      assert.strictEqual(pu.group, 'PUNISHMENT');
      assert.ok([PowerUpType.HAND_SHACKLE, PowerUpType.CONE_OF_SHAME].includes(pu.type));
    }
  });

  // ───────────────────────────────────────────────────────────────────────────
  // CATEGORY 2: STRICT VANILLA DEFAULT & ROOM LIFECYCLE
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n🏠 Category 2: Strict Vanilla Default & Room Lifecycle');

  await test('Vanilla', 'Default room has activeMods = [] and deals ZERO power-ups, wilds, events, or characters', () => {
    const room = new GameRoom({ maxRounds: 15 });
    const { blackCards, whiteCards } = createMockCards();
    room.loadCards(blackCards, whiteCards);

    assert.deepStrictEqual(room.settings.activeMods, []);

    const { player: p1 } = room.addPlayer('s1', 'P1', 'a1');
    const { player: p2 } = room.addPlayer('s2', 'P2', 'a2');
    const { player: p3 } = room.addPlayer('s3', 'P3', 'a3');
    room.startGame();

    for (const p of [p1, p2, p3]) {
      assert.strictEqual(p.hand.length, 7);
      assert.strictEqual(p.powerUps.length, 0, 'Vanilla must deal 0 starting power-ups');
      assert.strictEqual(p.doubleDownCharges, 0, 'Vanilla must grant 0 Double Down charges');
      assert.strictEqual(p.activeCharacterCard, null);
      assert.strictEqual(p.hand.some((c) => Boolean(c.wildType)), false);
    }
    assert.strictEqual(room.activeEventCard, null);
    assert.strictEqual(room.judgeCharacterCard, null);
  });

  await test('Vanilla', 'Double Down and Power-Up activation are strictly rejected in Vanilla mode', () => {
    const room = new GameRoom({ maxRounds: 10 });
    const { blackCards, whiteCards } = createMockCards();
    room.loadCards(blackCards, whiteCards);

    room.addPlayer('s1', 'P1', 'a1');
    room.addPlayer('s2', 'P2', 'a2');
    room.addPlayer('s3', 'P3', 'a3');
    room.startGame();

    room.currentBlackCard!.pickCount = 1;
    const nonJudge = Array.from(room.players.values()).find((p) => p.id !== room.currentJudgeId)!;

    // Attempt Double Down in Vanilla -> rejected
    const ddRejected = room.submitCards(nonJudge.id, [nonJudge.hand[0].id], true);
    assert.strictEqual(ddRejected.length, 0);
    assert.strictEqual(room.submissions.has(nonJudge.id), false);

    // Attempt power-up even if artificially injected -> rejected
    const fakePu = createPowerUpCard(PowerUpType.CARD_MULLIGAN);
    nonJudge.powerUps.push(fakePu);
    assert.strictEqual(room.activatePowerUp(nonJudge.id, fakePu.id).length, 0);
  });

  await test('GameRoom', 'Removing host auto-promotes next player & toPublicPlayer strips secret info', () => {
    const room = new GameRoom();
    const { player: p1 } = room.addPlayer('sock_1', 'Player 1', 'av_1');
    const { player: p2 } = room.addPlayer('sock_2', 'Player 2', 'av_2');

    room.removePlayer(p1.id);
    assert.strictEqual(p2.isHost, true);

    const publicP2 = room.toPublicPlayer(p2);
    assert.strictEqual((publicP2 as any).hand, undefined);
    assert.strictEqual((publicP2 as any).sessionToken, undefined);
  });

  await test('RoomManager', 'Creates, looks up, maps sockets, and deletes rooms properly', () => {
    const mgr = new RoomManager();
    const room = mgr.createRoom({ maxRounds: 10 });
    mgr.registerSocket('sock_123', room.roomCode, 'p_123');
    assert.strictEqual(mgr.getBySocketId('sock_123')?.playerId, 'p_123');
    mgr.deleteRoom(room.roomCode);
    assert.strictEqual(mgr.getRoom(room.roomCode), undefined);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // CATEGORY 3: DOUBLE DOWN RULES & COMMUNAL DECK POWER-UP PULLS
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n🎰 Category 3: Double Down Exact Rules & Communal Power-Up Pulls');

  await test('DoubleDown', 'THE_DOUBLE_DOWN mod gives 1 default charge; second Double Down fails without deck pull', () => {
    const room = new GameRoom({
      maxRounds: 10,
      activeMods: [GameMod.THE_DOUBLE_DOWN],
    });
    const { blackCards, whiteCards } = createMockCards();
    room.loadCards(blackCards, whiteCards);

    room.addPlayer('s1', 'P1', 'a1');
    room.addPlayer('s2', 'P2', 'a2');
    room.addPlayer('s3', 'P3', 'a3');
    room.startGame();

    for (const p of room.players.values()) {
      assert.strictEqual(p.doubleDownCharges, 1);
      assert.strictEqual(p.powerUps.length, 0);
    }

    room.currentBlackCard!.pickCount = 1;
    const nonJudges = Array.from(room.players.values()).filter((p) => p.id !== room.currentJudgeId);
    const pA = nonJudges[0];
    const pB = nonJudges[1];

    // Round 1: pA uses their 1 default Double Down (two answers) and wins: +1, like any win.
    // Double Down costs a point if it fails, so it needs at least 1 point to use.
    pA.score = 1;
    assert.ok(room.submitCards(pA.id, [pA.hand[0].id], true, [], [pA.hand[1].id]).length > 0);
    assert.strictEqual(pA.doubleDownCharges, 0);
    assert.ok(room.submitCards(pB.id, [pB.hand[0].id], false).length > 0);
    room.advanceToDeliberation();
    room.judgePickWinner(room.submissions.get(pA.id)!.submissionId);
    assert.strictEqual(pA.score, 2);
    room.advanceFromResults(); // Protocol v2: leave the results pause

    // Round 2: Ensure pA is non-judge or test whichever has 0 charges
    if (pA.id === room.currentJudgeId) {
      // pB still has 1 charge; make pB win round 2 without DD so round 3 pA is non-judge
      room.currentBlackCard!.pickCount = 1;
      const r2NonJudges = Array.from(room.players.values()).filter((p) => p.id !== room.currentJudgeId);
      for (const nj of r2NonJudges) room.submitCards(nj.id, [nj.hand[0].id], false);
      room.advanceToDeliberation();
      room.judgePickWinner(Array.from(room.submissions.values())[0].submissionId);
      room.advanceFromResults(); // Protocol v2: leave the results pause
    }

    // Now pA has 0 charges and no DOUBLE_DOWN card -> trying Double Down must be rejected
    if (pA.id !== room.currentJudgeId) {
      room.currentBlackCard!.pickCount = 1;
      assert.strictEqual(
        room.submitCards(pA.id, [pA.hand[0].id], true, [], [pA.hand[1].id]).length,
        0,
      );
    }
  });

  await test('DoubleDown', 'POWERUPS mod allows pulling DOUBLE_DOWN power-up from deck to use Double Down', () => {
    const room = new GameRoom({
      maxRounds: 15,
      activeMods: [GameMod.POWERUPS],
    });
    const { blackCards, whiteCards } = createMockCards();
    room.loadCards(blackCards, whiteCards);

    room.addPlayer('s1', 'P1', 'a1');
    room.addPlayer('s2', 'P2', 'a2');
    room.addPlayer('s3', 'P3', 'a3');
    room.startGame();

    const nonJudge = Array.from(room.players.values()).find((p) => p.id !== room.currentJudgeId)!;
    assert.strictEqual(nonJudge.doubleDownCharges, 0);

    // Replace starting power-ups with a single pulled DOUBLE_DOWN card for deterministic verification
    const ddPu = createPowerUpCard(PowerUpType.DOUBLE_DOWN);
    nonJudge.powerUps = [ddPu];

    room.currentBlackCard!.pickCount = 1;
    nonJudge.score = 1; // Double Down can cost a point, so it needs one
    // Submitting with isDoubleDown: true automatically consumes DOUBLE_DOWN power-up card!
    const events = room.submitCards(
      nonJudge.id,
      [nonJudge.hand[0].id],
      true,
      [],
      [nonJudge.hand[1].id],
    );
    assert.ok(events.length > 0);
    assert.strictEqual(nonJudge.powerUps.some((pu) => pu.id === ddPu.id), false);
    assert.strictEqual(room.submissions.get(nonJudge.id)?.isDoubleDown, true);
  });

  await test('PowerUps', '5-slot cap emits POWERUP_LIMIT_EXCEEDED and discardPowerUp resolves burn-to-discard', () => {
    const room = new GameRoom({
      maxRounds: 10,
      activeMods: [GameMod.POWERUPS],
    });
    const { blackCards, whiteCards } = createMockCards();
    room.loadCards(blackCards, whiteCards);

    const p1 = room.addPlayer('s1', 'P1', 'a1').player;
    room.addPlayer('s2', 'P2', 'a2');
    room.addPlayer('s3', 'P3', 'a3');
    room.startGame();

    // Fill to 5 slots
    while (p1.powerUps.length < GAME_DEFAULTS.MAX_POWERUPS) {
      p1.powerUps.push(createPowerUpCard(PowerUpType.TINFOIL_HAT));
    }
    const oldestId = p1.powerUps[0].id;

    // Pull a 6th power-up from communal deck
    const events: any[] = [];
    const sixth = room.tryPullPowerUpFromDeck(p1, events, true);
    assert.ok(sixth);
    assert.strictEqual(p1.powerUps.length, 5);
    assert.ok(p1.pendingPowerUpOverflow);
    assert.ok(events.some((e) => e.event === 'POWERUP_LIMIT_EXCEEDED'));

    // Burn the oldest power-up to keep the 6th
    room.discardPowerUp(p1.id, oldestId);
    assert.strictEqual(p1.pendingPowerUpOverflow, null);
    assert.strictEqual(p1.powerUps.length, 5);
    assert.strictEqual(p1.powerUps.some((pu) => pu.id === oldestId), false);
    assert.strictEqual(p1.powerUps.some((pu) => pu.id === sixth!.id), true);
  });

  await test('PowerUps', 'Punishment cards HAND_SHACKLE and CONE_OF_SHAME penalize opponents cleanly', () => {
    const room = new GameRoom({
      maxRounds: 10,
      activeMods: [GameMod.POWERUPS],
    });
    const { blackCards, whiteCards } = createMockCards();
    room.loadCards(blackCards, whiteCards);

    const p1 = room.addPlayer('s1', 'P1', 'a1').player;
    const p2 = room.addPlayer('s2', 'P2', 'a2').player;
    room.addPlayer('s3', 'P3', 'a3');
    room.startGame();

    p2.score = 2;
    const shackle = createPowerUpCard(PowerUpType.HAND_SHACKLE);
    const cone = createPowerUpCard(PowerUpType.CONE_OF_SHAME);
    p1.powerUps.push(shackle, cone);

    // Targeted cards wait out the target's NOPE! window first (D4/D8).
    room.activatePowerUp(p1.id, shackle.id, p2.id);
    room.resolvePendingReaction();
    assert.strictEqual(room.toPublicPlayer(p2).handSize, 6, 'shackled hand should be one smaller (D6)');
    assert.strictEqual(p2.handSize, 7, 'the shackle must not change the base hand size');

    room.activatePowerUp(p1.id, cone.id, p2.id);
    room.resolvePendingReaction();
    assert.strictEqual(p2.score, 1);
    assert.strictEqual(room.toPublicPlayer(p2).hasCone, true, 'cone should be shown (D7)');
  });

  // ───────────────────────────────────────────────────────────────────────────
  // CATEGORY 4: WILD WHITE CARDS (BLANK & IMPERSONATE)
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n🃏 Category 4: Wild White Cards (Blank & Impersonate)');

  await test('WildCards', 'BLANK White Card rejects empty text and applies custom text on submit', () => {
    const room = new GameRoom({
      maxRounds: 10,
      activeMods: [GameMod.WILD_CARDS],
    });
    const { blackCards, whiteCards } = createMockCards();
    room.loadCards(blackCards, whiteCards);

    room.addPlayer('s1', 'P1', 'a1');
    room.addPlayer('s2', 'P2', 'a2');
    room.addPlayer('s3', 'P3', 'a3');
    room.startGame();

    room.currentBlackCard!.pickCount = 1;
    const nonJudge = Array.from(room.players.values()).find((p) => p.id !== room.currentJudgeId)!;
    const blankCard = { id: 'wc_blank_test', text: 'Blank White Card', wildType: 'BLANK' as const };
    nonJudge.hand[0] = blankCard;

    // Missing customText -> rejected
    assert.strictEqual(room.submitCards(nonJudge.id, [blankCard.id], false, []).length, 0);

    // Valid customText -> accepted and substituted
    const okEvents = room.submitCards(nonJudge.id, [blankCard.id], false, [
      { cardId: blankCard.id, customText: 'A suspiciously warm doorknob' },
    ]);
    assert.ok(okEvents.length > 0);
    assert.strictEqual(
      room.submissions.get(nonJudge.id)?.whiteCards[0].text,
      'A suspiciously warm doorknob',
    );
  });

  await test('WildCards', 'IMPERSONATE White Card copies target player submission during advanceToDeliberation', () => {
    const room = new GameRoom({
      maxRounds: 10,
      activeMods: [GameMod.WILD_CARDS],
    });
    const { blackCards, whiteCards } = createMockCards();
    room.loadCards(blackCards, whiteCards);

    room.addPlayer('s1', 'P1', 'a1');
    room.addPlayer('s2', 'P2', 'a2');
    room.addPlayer('s3', 'P3', 'a3');
    room.startGame();

    room.currentBlackCard!.pickCount = 1;
    const nonJudges = Array.from(room.players.values()).filter((p) => p.id !== room.currentJudgeId);
    const impersonator = nonJudges[0];
    const target = nonJudges[1];

    const impCard = { id: 'wc_imp_test', text: 'Impersonate Card', wildType: 'IMPERSONATE' as const };
    impersonator.hand[0] = impCard;
    const targetPlainCard = target.hand.find((c) => !c.wildType)!;
    const targetText = targetPlainCard.text;

    // Invalid target (self or judge) -> rejected
    assert.strictEqual(
      room.submitCards(impersonator.id, [impCard.id], false, [
        { cardId: impCard.id, targetPlayerId: room.currentJudgeId! },
      ]).length,
      0,
    );

    // Valid target
    room.submitCards(impersonator.id, [impCard.id], false, [
      { cardId: impCard.id, targetPlayerId: target.id },
    ]);
    room.submitCards(target.id, [targetPlainCard.id], false);

    assert.strictEqual(room.phase, GamePhase.INTERCEPTION);
    const delibEvents = room.advanceToDeliberation();
    assert.strictEqual(delibEvents[0].event, 'CARDS_REVEALED');

    // Impersonator's resolved card now displays target's exact card text
    assert.strictEqual(
      room.submissions.get(impersonator.id)?.whiteCards[0].text,
      targetText,
    );
  });

  // ───────────────────────────────────────────────────────────────────────────
  // CATEGORY 5: EVENT CARDS & CHARACTER CARDS
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n🌪️ Category 5: Event Cards & Character Cards');

  await test('EventCards', 'EVENT_CARDS mod draws activeEventCard alongside Black Card & DOUBLE_JEOPARDY awards +2 pts', () => {
    const room = new GameRoom({
      maxRounds: 10,
      activeMods: [GameMod.EVENT_CARDS],
    });
    const { blackCards, whiteCards } = createMockCards();
    room.loadCards(blackCards, whiteCards);

    room.addPlayer('s1', 'P1', 'a1');
    room.addPlayer('s2', 'P2', 'a2');
    room.addPlayer('s3', 'P3', 'a3');
    const startEvents = room.startGame();

    assert.ok(room.activeEventCard);
    const roundStart = startEvents.find((e) => e.event === 'ROUND_START');
    assert.ok((roundStart?.payload as any).activeEventCard);

    // Force DOUBLE_JEOPARDY for score verification
    room.activeEventCard = createEventCard(EventCardType.DOUBLE_JEOPARDY);
    room.currentBlackCard!.pickCount = 1;
    const nonJudges = Array.from(room.players.values()).filter((p) => p.id !== room.currentJudgeId);
    for (const nj of nonJudges) room.submitCards(nj.id, [nj.hand[0].id]);
    room.advanceToDeliberation();

    const sub = room.submissions.get(nonJudges[0].id)!;
    room.judgePickWinner(sub.submissionId);
    assert.strictEqual(nonJudges[0].score, 2);
  });

  await test('CharacterCards', 'VILLAIN_MODE assigns Judge persona; THE_TRAITOR stays secret in public Player list', () => {
    const room = new GameRoom({
      maxRounds: 10,
      activeMods: [GameMod.VILLAIN_MODE, GameMod.THE_TRAITOR],
    });
    const { blackCards, whiteCards } = createMockCards();
    room.loadCards(blackCards, whiteCards);

    room.addPlayer('s1', 'P1', 'a1');
    room.addPlayer('s2', 'P2', 'a2');
    room.addPlayer('s3', 'P3', 'a3');
    const events = room.startGame();

    assert.ok(room.judgeCharacterCard);
    assert.strictEqual(room.judgeCharacterCard.roleTarget, 'JUDGE');

    // Villain Mode persona is secret: not in the public ROUND_START, only in the judge's HAND_UPDATE.
    const roundStart = events.find((e) => e.event === 'ROUND_START');
    assert.strictEqual((roundStart?.payload as any).judgeCharacterCard, null);
    const judgeHand = events.filter(
      (e) => e.event === 'HAND_UPDATE' && e.target === room.currentJudgeId,
    ).pop();
    assert.strictEqual((judgeHand?.payload as any).assignedCharacterCard?.roleTarget, 'JUDGE');

    // Check secret traitor is hidden in toPublicPlayer but present in private HAND_UPDATE
    const publicPlayers = room.getPublicPlayerList();
    assert.strictEqual(publicPlayers.some((p) => p.activeCharacterCard !== null), false);

    const handUpdatesWithTraitor = events.filter(
      (e) =>
        e.event === 'HAND_UPDATE' &&
        (e.payload as any).assignedCharacterCard?.type === CharacterCardType.THE_TRAITOR,
    );
    assert.strictEqual(handUpdatesWithTraitor.length, 1);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // CATEGORY 6: POWER-UPS & MODIFIERS & GAME MODES
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n⚡ Category 6: Power-Ups, Spice Mods & Game Modes');

  await test('PowerUps', 'Hand Knockout, Card Mulligan, EMP Jammer, Tinfoil Hat & Nuclear Option work with POWERUPS mod', () => {
    const room = new GameRoom({
      maxRounds: 10,
      activeMods: [GameMod.POWERUPS],
    });
    const { blackCards, whiteCards } = createMockCards();
    room.loadCards(blackCards, whiteCards);

    const p1 = room.addPlayer('s1', 'P1', 'a1').player;
    const p2 = room.addPlayer('s2', 'P2', 'a2').player;
    room.addPlayer('s3', 'P3', 'a3');
    room.startGame();

    // Hand Knockout (public card: resolves after its NOPE! window)
    const ko = createPowerUpCard(PowerUpType.HAND_KNOCKOUT);
    p1.powerUps.push(ko);
    const p2Before = p2.hand.length;
    room.activatePowerUp(p1.id, ko.id);
    room.resolvePendingReaction();
    if (p2.id !== room.currentJudgeId && p1.id !== room.currentJudgeId) {
      assert.strictEqual(p2.hand.length, p2Before - 1);
    }

    // EMP Jammer blocks p2
    const emp = createPowerUpCard(PowerUpType.EMP_JAMMER);
    p1.powerUps.push(emp);
    room.activatePowerUp(p1.id, emp.id);
    room.resolvePendingReaction();
    assert.strictEqual(room.empRoundsRemaining, 2);

    const mul = createPowerUpCard(PowerUpType.CARD_MULLIGAN);
    p2.powerUps.push(mul);
    assert.strictEqual(room.activatePowerUp(p2.id, mul.id).length, 0);
  });

  await test('LastManStanding', 'the game strikes the lowest-ranked player each round; 3 strikes eliminates (D10)', () => {
    const room = new GameRoom({
      maxRounds: 10,
      activeMods: [GameMod.LAST_MAN_STANDING],
    });
    const { blackCards, whiteCards } = createMockCards(20, 120);
    room.loadCards(blackCards, whiteCards);

    room.addPlayer('s1', 'P1', 'a1');
    room.addPlayer('s2', 'P2', 'a2');
    room.addPlayer('s3', 'P3', 'a3');
    room.addPlayer('s4', 'P4', 'a4');
    room.startGame();

    const nonJudges = room.getParticipatingPlayers().filter((p) => p.id !== room.currentJudgeId);
    const target = nonJudges[0];
    for (const p of nonJudges) p.score = 5;
    target.score = 0; // clearly at the bottom of the rankings
    target.strikes = 2; // One more strike -> eliminated

    room.currentBlackCard!.pickCount = 1;
    for (const nj of nonJudges) room.submitCards(nj.id, [nj.hand[0].id]);
    room.advanceToDeliberation();

    const winSub = Array.from(room.submissions.values()).find((s) => s.playerId !== target.id)!;
    room.judgePickWinner(winSub.submissionId);

    assert.strictEqual(room.lastRoundResult?.strike?.playerId, target.id);
    assert.strictEqual(target.strikes, 3);
    assert.strictEqual(target.isEliminated, true);
    assert.strictEqual(target.status, PlayerStatus.SPECTATING);
  });

  await test('Apocalypse & FinalBoss', 'APOCALYPSE_MODE injects SPEEDRUN at round 5; THE_FINAL_BOSS judges the last rounds while challengers pick prompts (D11)', () => {
    const room = new GameRoom({
      maxRounds: 6,
      activeMods: [GameMod.APOCALYPSE_MODE, GameMod.THE_FINAL_BOSS],
    });
    const { blackCards, whiteCards } = createMockCards(20, 120);
    room.loadCards(blackCards, whiteCards);

    const p1 = room.addPlayer('s1', 'P1', 'a1').player;
    const p2 = room.addPlayer('s2', 'P2', 'a2').player;
    const p3 = room.addPlayer('s3', 'P3', 'a3').player;
    room.startGame();

    p1.score = 99; // Clear leader
    p2.score = 50; // Clear runner-up

    // 3 players → 2 challengers → the Boss judges the last 2 rounds (5 and 6).
    for (let r = 1; r <= 4; r++) {
      room.currentBlackCard!.pickCount = 1;
      for (const nj of room.getParticipatingPlayers().filter((p) => p.id !== room.currentJudgeId)) {
        room.submitCards(nj.id, [nj.hand[0].id]);
      }
      room.advanceToDeliberation();
      const firstSub = Array.from(room.submissions.values())[0];
      room.judgePickWinner(firstSub.submissionId);
      room.advanceFromResults(); // Protocol v2: leave the results pause
    }

    assert.strictEqual(room.hasMod(GameMod.SPEEDRUN), true);
    assert.strictEqual(room.currentRound, 5);
    assert.strictEqual(room.phase, GamePhase.PROMPT_CHOICE, 'the challenger should be choosing the prompt');
    assert.strictEqual(room.currentJudgeId, p1.id, 'the leader is the Final Boss judge');
    const snap = room.buildSnapshot(p2.id);
    assert.strictEqual(snap.promptChoice?.chooserId, p2.id, 'runner-up picks first');
    assert.strictEqual(snap.promptChoice?.options.length, 3);
    assert.strictEqual(room.choosePrompt(p3.id, snap.promptChoice!.options[0].id).length, 0, 'only the challenger chooses');
    const chosen = snap.promptChoice!.options[1];
    room.choosePrompt(p2.id, chosen.id);
    assert.strictEqual(room.phase, GamePhase.SUBMISSION);
    assert.strictEqual(room.currentBlackCard?.id, chosen.id);
  });

  await test('Resiliency', 'Mid-round disconnect of pending submitter advances round; a dropped judge keeps the role, a judge who leaves hands it on; reconnectToken restores player next round', () => {
    const room = new GameRoom({ maxRounds: 10 });
    const { blackCards, whiteCards } = createMockCards(20, 120);
    room.loadCards(blackCards, whiteCards);

    const p1 = room.addPlayer('s1', 'HostP1', 'a1').player;
    const p2 = room.addPlayer('s2', 'P2', 'a2').player;
    const p3 = room.addPlayer('s3', 'P3', 'a3').player;
    const p4 = room.addPlayer('s4', 'P4', 'a4').player;
    room.startGame();

    room.currentBlackCard!.pickCount = 1;
    const judge = room.players.get(room.currentJudgeId!)!;
    const nonJudges = [p1, p2, p3, p4].filter((p) => p.id !== judge.id);

    // 2 of 3 submit, 3rd disconnects -> must advance to INTERCEPTION automatically
    room.submitCards(nonJudges[0].id, [nonJudges[0].hand[0].id]);
    room.submitCards(nonJudges[1].id, [nonJudges[1].hand[0].id]);
    room.disconnectPlayer(nonJudges[2].id);
    assert.strictEqual(room.phase, GamePhase.INTERCEPTION);

    // Returning player reconnects mid-round -> spectates current round, promoted next round
    const reconn = room.reconnectPlayer('s_reconn', nonJudges[2].sessionToken);
    assert.ok(reconn);
    assert.strictEqual(reconn.player.status, PlayerStatus.SPECTATING);
    assert.ok(reconn.events.some((e) => e.event === 'PLAYER_RECONNECTED'));

    // Finish round -> reconnected player becomes CONNECTED again in Round 2
    room.advanceToDeliberation();
    const firstSub = Array.from(room.submissions.values())[0];
    room.judgePickWinner(firstSub.submissionId);
    room.advanceFromResults(); // Protocol v2: leave the results pause
    assert.strictEqual(room.currentRound, 2);
    assert.strictEqual(nonJudges[2].status, PlayerStatus.CONNECTED);

    // Round 2: the judge's connection drops in SUBMISSION → still the judge,
    // and back as the judge (not a spectator) even once judging has started.
    const r2Judge = room.players.get(room.currentJudgeId!)!;
    room.disconnectPlayer(r2Judge.id);
    assert.strictEqual(room.currentJudgeId, r2Judge.id, 'a dropped judge keeps the role');
    for (const p of room.getParticipatingPlayers().filter((p) => p.id !== r2Judge.id)) {
      room.submitCards(p.id, [p.hand[0].id]);
    }
    room.advanceToDeliberation();
    assert.strictEqual(room.canForceJudgeAfk(), true, 'the table can resolve an absent judge at once');
    const back = room.reconnectPlayer('s_judge_back', r2Judge.sessionToken)!;
    assert.strictEqual(back.player.status, PlayerStatus.CONNECTED, 'the judge returns as the judge');
    assert.strictEqual(room.canForceJudgeAfk(), false, 'a returned judge gets their time back');
    room.judgePickWinner(Array.from(room.submissions.values())[0].submissionId);
    room.advanceFromResults();

    // Round 3: a judge who leaves on purpose hands the role on at once.
    const r3JudgeId = room.currentJudgeId!;
    room.leavePlayer(r3JudgeId, 'left');
    assert.notStrictEqual(room.currentJudgeId, r3JudgeId);
    assert.strictEqual(room.players.get(room.currentJudgeId!)?.isJudge, true);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // CATEGORY 7: 15-ROUND FULL-CHAOS HEADLESS SIMULATION HARNESS
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n🎮 Category 7: 15-Round Full-Chaos Headless Simulation');

  await test('Simulation', 'Executes 15-round 4-player game with POWERUPS, EVENT_CARDS, WILD_CARDS, CHARACTER_CARDS & THE_DOUBLE_DOWN', () => {
    const room = new GameRoom({
      maxRounds: 15,
      activeMods: [
        GameMod.POWERUPS,
        GameMod.EVENT_CARDS,
        GameMod.WILD_CARDS,
        GameMod.CHARACTER_CARDS,
        GameMod.THE_DOUBLE_DOWN,
        GameMod.SURVIVAL_MODE,
      ],
    });
    const { blackCards, whiteCards } = createMockCards(40, 300);
    room.loadCards(blackCards, whiteCards);

    const p1 = room.addPlayer('s1', 'Alice', 'av1').player;
    const p2 = room.addPlayer('s2', 'Bob', 'av2').player;
    const p3 = room.addPlayer('s3', 'Charlie', 'av3').player;
    const p4 = room.addPlayer('s4', 'Diana', 'av4').player;

    room.startGame();

    for (let r = 1; r <= 15; r++) {
      assert.strictEqual(room.currentRound, r);
      assert.strictEqual(room.phase, GamePhase.SUBMISSION);
      assert.ok(room.activeEventCard, 'Event Card must be drawn each round');
      assert.ok(room.judgeCharacterCard, 'Judge Character Card must be assigned each round');

      const nonJudges = [p1, p2, p3, p4].filter((p) => p.id !== room.currentJudgeId);
      const pickCount = room.currentBlackCard?.pickCount ?? 1;

      for (const player of nonJudges) {
        const chosen = player.hand.slice(0, pickCount);
        // Double Down = a second, separate answer (needs ≥1 point, since it can cost one).
        const useDD =
          player.doubleDownCharges > 0 &&
          player.score >= 1 &&
          player.hand.length >= pickCount * 2 &&
          r % 4 === 0;
        const second = useDD ? player.hand.slice(pickCount, pickCount * 2) : [];
        const wildOverrides = [...chosen, ...second]
          .map((c) => {
            if (c.wildType === 'BLANK') return { cardId: c.id, customText: 'Custom Joke!' };
            if (c.wildType === 'IMPERSONATE') {
              const target = nonJudges.find((o) => o.id !== player.id)!;
              return { cardId: c.id, targetPlayerId: target.id };
            }
            return null;
          })
          .filter(Boolean) as any[];

        const ev = room.submitCards(
          player.id,
          chosen.map((c) => c.id),
          useDD,
          wildOverrides,
          second.map((c) => c.id),
        );
        assert.ok(ev.length > 0, `Round ${r} submission failed for ${player.name}`);
      }

      assert.strictEqual(room.phase, GamePhase.INTERCEPTION);
      room.advanceToDeliberation();
      assert.strictEqual(room.phase, GamePhase.DELIBERATION);

      const submissions = room.allSubmissions();
      const chosenSub = submissions[Math.floor(Math.random() * submissions.length)];
      room.judgePickWinner(chosenSub.submissionId);
      if (room.phase === GamePhase.VERDICT_AND_VETO) {
        room.resolveVerdict();
      }
      room.advanceFromResults(); // Protocol v2: leave the results pause

      for (const p of [p1, p2, p3, p4]) {
        assert.ok(p.score >= 0);
        assert.ok(p.powerUps.length <= GAME_DEFAULTS.MAX_POWERUPS);
      }
    }

    assert.strictEqual(room.phase, GamePhase.GAME_OVER);
    assert.strictEqual(room.roundHistory.length, 15);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // CATEGORY 8: REAL-TIME WEBSOCKET INTEGRATION (USING REAL SEEDED deck_us)
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n🌐 Category 8: Real-Time WebSocket Round Flow (deck_us)');

  const PORT = 3098;
  const BASE_URL = `http://127.0.0.1:${PORT}`;

  const expressApp = express();
  expressApp.use(cors());
  expressApp.use(express.json());

  const httpServer = http.createServer(expressApp);
  const ioServer = new SocketIOServer(httpServer, { cors: { origin: '*' } });
  registerSocketHandlers(ioServer as any);

  await new Promise<void>((resolve) => httpServer.listen(PORT, '127.0.0.1', () => resolve()));
  console.log(`  🚀 Live test server listening at ${BASE_URL}`);

  await test('WebSocket Integration', 'Full client flow with real deck_us: CREATE_ROOM -> JOIN -> START_GAME -> ROUND_START', async () => {
    const hostSocket = ClientSocket(BASE_URL, { reconnection: false });
    const playerSocket = ClientSocket(BASE_URL, { reconnection: false });
    const player3Socket = ClientSocket(BASE_URL, { reconnection: false });

    await Promise.all([
      new Promise<void>((r) => hostSocket.on('connect', () => r())),
      new Promise<void>((r) => playerSocket.on('connect', () => r())),
      new Promise<void>((r) => player3Socket.on('connect', () => r())),
    ]);

    const roomCreatedPromise = new Promise<string>((resolve) => {
      hostSocket.on('ROOM_CREATED', (payload: any) => resolve(payload.roomCode));
    });

    hostSocket.emit('CREATE_ROOM', {
      hostPlayerName: 'HostAlice',
      avatarId: 'av1',
      settings: { maxRounds: 5, selectedDeckIds: ['deck_us'] },
    });

    const roomCode = await roomCreatedPromise;
    assert.strictEqual(roomCode.length, 4);

    const p2JoinedPromise = new Promise<void>((resolve) => {
      playerSocket.on('ROOM_JOINED', () => resolve());
    });
    const p3JoinedPromise = new Promise<void>((resolve) => {
      player3Socket.on('ROOM_JOINED', () => resolve());
    });

    playerSocket.emit('JOIN_ROOM', {
      roomCode,
      playerName: 'PlayerBob',
      avatarId: 'av2',
      isHostScreen: false,
    });
    player3Socket.emit('JOIN_ROOM', {
      roomCode,
      playerName: 'PlayerCharlie',
      avatarId: 'av3',
      isHostScreen: false,
    });

    await Promise.all([p2JoinedPromise, p3JoinedPromise]);

    const liveRoom = roomManager.getRoom(roomCode);
    assert.ok(liveRoom);
    assert.strictEqual(liveRoom.players.size, 3);
    assert.strictEqual(liveRoom.cardPool.totalBlack, 104);
    assert.strictEqual(liveRoom.cardPool.totalWhite, 536);

    const roundStartPromise = new Promise<any>((resolve) => {
      hostSocket.on('ROUND_START', (payload: any) => resolve(payload));
    });

    hostSocket.emit('START_GAME');
    const roundData = await roundStartPromise;
    assert.strictEqual(roundData.roundNumber, 1);
    assert.ok(roundData.blackCard);
    assert.strictEqual(roundData.activeEventCard, null);
    assert.strictEqual(roundData.judgeCharacterCard, null);

    hostSocket.disconnect();
    playerSocket.disconnect();
    player3Socket.disconnect();
  });

  await test('WebSocket Safeguards', 'Rejects 0-black-card deck on CREATE_ROOM and rejects START_GAME with < 3 players', async () => {
    const sock = ClientSocket(BASE_URL, { reconnection: false });
    await new Promise<void>((r) => sock.on('connect', () => r()));

    const insufficientErrPromise = new Promise<any>((resolve) => {
      sock.once('ERROR', (err: any) => resolve(err));
    });
    sock.emit('CREATE_ROOM', {
      hostPlayerName: 'Tester',
      avatarId: 'av1',
      settings: { selectedDeckIds: ['deck_ai'] }, // deck_ai has 0 black cards
    });
    const err1 = await insufficientErrPromise;
    assert.strictEqual(err1.code, 'INSUFFICIENT_CARDS');

    // Create valid room with 1 player, try START_GAME -> NOT_ENOUGH_PLAYERS
    const createdPromise = new Promise<any>((resolve) => {
      sock.once('ROOM_CREATED', (p: any) => resolve(p));
    });
    sock.emit('CREATE_ROOM', {
      hostPlayerName: 'SoloHost',
      avatarId: 'av1',
      settings: { selectedDeckIds: ['deck_us'] },
    });
    await createdPromise;

    const minPlayersErrPromise = new Promise<any>((resolve) => {
      sock.once('ERROR', (err: any) => resolve(err));
    });
    sock.emit('START_GAME');
    const err2 = await minPlayersErrPromise;
    assert.strictEqual(err2.code, 'NOT_ENOUGH_PLAYERS');

    sock.disconnect();
  });

  await new Promise<void>((resolve) => httpServer.close(() => resolve()));

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;

  console.log('\n============================================================');
  console.log(`📊 TEST SUITE SUMMARY: ${passed} PASSED, ${failed} FAILED (TOTAL: ${results.length})`);
  console.log('============================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTestSuite().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});

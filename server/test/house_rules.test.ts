// =============================================================================
// house_rules.test.ts — Owner design decisions (2 Dec 2026)
//
// Pins down rules the owner set explicitly, so a future refactor can't drift:
//   • Vanilla is vanilla: the Side Deck is an opt-in mod, not core CAH.
//   • Side Deck: once per round, pulls 2 white cards, point cost is a host toggle.
//   • White-card hand cap; overflow lets the player choose which pulled cards to keep.
//   • Power-up tray cap of 5; overflow lets the player keep or burn.
//   • Starting power-ups: <5 rounds → 0, 5–10 → 1, 11+ → 2.
//   • Villain Mode persona is secret to the judge.
//   • Steal Your Answer swaps the two answers.
// =============================================================================

import assert from 'node:assert';
import {
  GameMod,
  GamePhase,
  PlayerStatus,
  PowerUpType,
  GAME_DEFAULTS,
  getStartingPowerUpCount,
} from '@ras/shared';
import { GameRoom, createPowerUpCard } from '../src/engine';
import type { GameEvent } from '../src/engine';

const results: boolean[] = [];

async function test(category: string, name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    results.push(true);
    console.log(`  ✓ [${category}] ${name}`);
  } catch (err: any) {
    results.push(false);
    console.error(`  ✗ [${category}] ${name}`);
    console.error(`    -> ${err?.stack ?? err}`);
  }
}

function makeRoom(mods: GameMod[] = [], extra: Record<string, unknown> = {}) {
  const room = new GameRoom({ activeMods: mods, ...extra });
  room.loadCards(
    Array.from({ length: 40 }, (_, i) => ({ id: `b${i}`, text: 'Why _______?', pickCount: 1 })),
    Array.from({ length: 400 }, (_, i) => ({ id: `w${i}`, text: `White ${i}` })),
  );
  const ps = Array.from({ length: 4 }, (_, i) => room.addPlayer(`s${i}`, `P${i}`, 'av').player);
  const startEvents = room.startGame();
  return { room, ps, startEvents };
}

const nonJudges = (room: GameRoom) =>
  [...room.players.values()].filter((p) => p.id !== room.currentJudgeId);

function whiteCardCount(room: GameRoom): number {
  let n = room.cardPool.totalWhite;
  for (const p of room.players.values()) {
    n += p.hand.length + (p.pendingWhiteChoice?.offeredCards.length ?? 0);
  }
  for (const s of room.allSubmissions()) n += s.whiteCards.length;
  return n;
}

/** Plays one full round: everyone submits, the judge picks the first card. */
function playRound(room: GameRoom) {
  for (const p of nonJudges(room)) room.submitCards(p.id, [p.hand[0].id]);
  const ev = room.advanceToDeliberation();
  room.judgePickWinner((ev[0].payload as any).submissions[0].submissionId);
  room.advanceFromResults(); // Protocol v2: leave the results pause
}

/** From DELIBERATION: judge picks the first answer, then leave the results pause. */
function playRoundFrom(room: GameRoom) {
  const first = room.allSubmissions()[0];
  room.judgePickWinner(first.submissionId);
  room.advanceFromResults();
}

const handUpdateFor = (events: GameEvent[], playerId: string) =>
  [...events].reverse().find((e) => e.event === 'HAND_UPDATE' && e.target === playerId)
    ?.payload as any;

async function run() {
  console.log('\n============================================================');
  console.log('🏠 RUNNING HOUSE RULES SUITE');
  console.log('============================================================\n');

  // ── Side Deck ────────────────────────────────────────────────────────────
  console.log('🂠 Category 1: Side Deck');

  await test('SideDeck', 'vanilla has no side deck at all', () => {
    const { room } = makeRoom();
    const p = nonJudges(room)[0];
    p.score = 5;
    const before = p.hand.length;
    assert.strictEqual(room.sideDeckDraw(p.id).length, 0);
    assert.strictEqual(p.hand.length, before);
    assert.strictEqual(p.score, 5);
  });

  await test('SideDeck', 'with the mod and point cost on: costs 1 point, gives 2 cards, needs a point', () => {
    const { room } = makeRoom([GameMod.SIDE_DECK], { sideDeckCostsPoint: true });
    const [broke, rich] = nonJudges(room);
    assert.strictEqual(room.sideDeckDraw(broke.id).length, 0, 'pulled with 0 points');
    rich.score = 3;
    const before = rich.hand.length;
    const ev = room.sideDeckDraw(rich.id);
    assert.ok(ev.length > 0);
    assert.strictEqual(rich.score, 2);
    assert.strictEqual(rich.hand.length, before + GAME_DEFAULTS.SIDE_DECK_DRAW_COUNT);
  });

  await test('SideDeck', 'with point cost off: free, even at 0 points', () => {
    const { room } = makeRoom([GameMod.SIDE_DECK], { sideDeckCostsPoint: false });
    const p = nonJudges(room)[0];
    const before = p.hand.length;
    assert.ok(room.sideDeckDraw(p.id).length > 0);
    assert.strictEqual(p.score, 0);
    assert.strictEqual(p.hand.length, before + 2);
  });

  await test('SideDeck', 'once per round, available again next round', () => {
    const { room } = makeRoom([GameMod.SIDE_DECK], { sideDeckCostsPoint: false });
    const p = nonJudges(room)[0];
    assert.ok(room.sideDeckDraw(p.id).length > 0);
    assert.strictEqual(room.sideDeckDraw(p.id).length, 0, 'second pull in the same round');
    playRound(room);
    if (p.id !== room.currentJudgeId) {
      assert.ok(room.sideDeckDraw(p.id).length > 0, 'not reset for the next round');
    }
  });

  await test('SideDeck', 'judge cannot pull; HAND_UPDATE says whether a pull is available', () => {
    const { room, startEvents } = makeRoom([GameMod.SIDE_DECK], { sideDeckCostsPoint: true });
    assert.strictEqual(room.sideDeckDraw(room.currentJudgeId!).length, 0);
    const p = nonJudges(room)[0];
    assert.strictEqual(handUpdateFor(startEvents, p.id).sideDeckDrawAvailable, false, '0 points');
    const vanilla = makeRoom();
    const vp = nonJudges(vanilla.room)[0];
    assert.strictEqual(handUpdateFor(vanilla.startEvents, vp.id).sideDeckDrawAvailable, false);
  });

  // ── White-card hand cap ──────────────────────────────────────────────────
  console.log('\n✋ Category 2: White-card hand cap & choices');

  await test('HandCap', 'pulling past the cap offers a choice of which pulled cards to keep', () => {
    const { room } = makeRoom([GameMod.SIDE_DECK], { sideDeckCostsPoint: false });
    const p = nonJudges(room)[0];
    const cap = room.maxWhiteCards();
    p.hand.push(...room.cardPool.drawWhiteCards(cap - 1 - p.hand.length)); // one space left
    const total = whiteCardCount(room);

    const ev = room.sideDeckDraw(p.id);
    const choice = ev.find((e) => e.event === 'WHITE_CARD_CHOICE');
    assert.ok(choice, 'no WHITE_CARD_CHOICE event');
    assert.strictEqual(choice!.target, p.id);
    const offered = (choice!.payload as any).offeredCards;
    assert.strictEqual(offered.length, 2);
    assert.strictEqual((choice!.payload as any).keepCount, 1);
    assert.strictEqual(p.hand.length, cap - 1, 'cards were added before choosing');
    assert.strictEqual(whiteCardCount(room), total);

    room.resolveWhiteChoice(p.id, [offered[1].id]);
    assert.strictEqual(p.hand.length, cap);
    assert.ok(p.hand.some((c) => c.id === offered[1].id), 'chosen card not kept');
    assert.ok(!p.hand.some((c) => c.id === offered[0].id), 'unchosen card kept');
    assert.strictEqual(p.pendingWhiteChoice, null);
    assert.strictEqual(whiteCardCount(room), total, 'white cards leaked');
  });

  await test('HandCap', 'invalid choices are rejected (too many, or cards not offered)', () => {
    const { room } = makeRoom([GameMod.SIDE_DECK], { sideDeckCostsPoint: false });
    const p = nonJudges(room)[0];
    p.hand.push(...room.cardPool.drawWhiteCards(room.maxWhiteCards() - 1 - p.hand.length));
    const ev = room.sideDeckDraw(p.id);
    const offered = (ev.find((e) => e.event === 'WHITE_CARD_CHOICE')!.payload as any).offeredCards;
    assert.strictEqual(room.resolveWhiteChoice(p.id, offered.map((c: any) => c.id)).length, 0);
    assert.strictEqual(room.resolveWhiteChoice(p.id, [p.hand[0].id]).length, 0);
    assert.ok(p.pendingWhiteChoice, 'choice cleared by an invalid answer');
  });

  await test('HandCap', 'a full hand cannot use the side deck', () => {
    const { room } = makeRoom([GameMod.SIDE_DECK], { sideDeckCostsPoint: false });
    const p = nonJudges(room)[0];
    p.hand.push(...room.cardPool.drawWhiteCards(room.maxWhiteCards() - p.hand.length));
    assert.strictEqual(room.sideDeckDraw(p.id).length, 0);
  });

  await test('HandCap', 'an unanswered choice is auto-resolved when the player submits', () => {
    const { room } = makeRoom([GameMod.SIDE_DECK], { sideDeckCostsPoint: false });
    const p = nonJudges(room)[0];
    p.hand.push(...room.cardPool.drawWhiteCards(room.maxWhiteCards() - 1 - p.hand.length));
    const total = whiteCardCount(room);
    room.sideDeckDraw(p.id);
    room.submitCards(p.id, [p.hand[0].id]);
    assert.strictEqual(p.pendingWhiteChoice, null);
    assert.ok(room.submissions.has(p.id));
    assert.strictEqual(whiteCardCount(room), total, 'white cards leaked');
  });

  await test('HandCap', 'Supply Drop event never pushes a hand past the cap', () => {
    const { room } = makeRoom([GameMod.EVENT_CARDS]);
    for (let i = 0; i < 30; i++) {
      for (const p of room.players.values()) {
        assert.ok(p.hand.length <= room.maxWhiteCards(), `hand of ${p.hand.length}`);
      }
      if (room.phase === GamePhase.GAME_OVER) break;
      playRound(room);
    }
  });

  // ── Power-up tray ────────────────────────────────────────────────────────
  console.log('\n⚡ Category 3: Power-up tray');

  await test('PowerUps', 'a second overflow while one is pending does not overwrite it', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    const p = nonJudges(room)[0];
    p.powerUps = Array.from({ length: GAME_DEFAULTS.MAX_POWERUPS }, () =>
      createPowerUpCard(PowerUpType.CARD_MULLIGAN),
    );
    const events: GameEvent[] = [];
    const first = room.tryPullPowerUpFromDeck(p, events, true);
    assert.ok(first && p.pendingPowerUpOverflow?.id === first.id);
    const second = room.tryPullPowerUpFromDeck(p, events, true);
    assert.strictEqual(second, null);
    assert.strictEqual(p.pendingPowerUpOverflow?.id, first!.id, 'pending card was overwritten');
  });

  await test('PowerUps', 'player can keep the new card (burning a slot) or burn the new card', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    const p = nonJudges(room)[0];
    p.powerUps = Array.from({ length: 5 }, () => createPowerUpCard(PowerUpType.CARD_MULLIGAN));
    const newCard = room.tryPullPowerUpFromDeck(p, [], true)!;
    const burned = p.powerUps[2].id;
    room.discardPowerUp(p.id, burned);
    assert.ok(p.powerUps.some((c) => c.id === newCard.id));
    assert.ok(!p.powerUps.some((c) => c.id === burned));
    assert.strictEqual(p.powerUps.length, 5);

    const another = room.tryPullPowerUpFromDeck(p, [], true)!;
    room.discardPowerUp(p.id, another.id);
    assert.ok(!p.powerUps.some((c) => c.id === another.id));
    assert.strictEqual(p.pendingPowerUpOverflow, null);
  });

  await test('PowerUps', 'HAND_UPDATE carries pending choices so a reconnecting client can show them', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    const p = nonJudges(room)[0];
    p.powerUps = Array.from({ length: 5 }, () => createPowerUpCard(PowerUpType.CARD_MULLIGAN));
    const pending = room.tryPullPowerUpFromDeck(p, [], true)!;
    const ev = room.discardPowerUp(p.id, 'not-a-card');
    assert.strictEqual(ev.length, 0);
    const update = handUpdateFor(room.reconnectPlayer('new-sock', p.sessionToken)!.events, p.id);
    assert.strictEqual(update.pendingPowerUp.id, pending.id);
    assert.strictEqual(update.pendingWhiteChoice, null);
  });

  await test('PowerUps', 'starting power-ups: <5 rounds → 0, 5–10 → 1, 11+ → 2', () => {
    assert.strictEqual(getStartingPowerUpCount(1), 0);
    assert.strictEqual(getStartingPowerUpCount(4), 0);
    assert.strictEqual(getStartingPowerUpCount(5), 1);
    assert.strictEqual(getStartingPowerUpCount(10), 1);
    assert.strictEqual(getStartingPowerUpCount(11), 2);
    assert.strictEqual(getStartingPowerUpCount(50), 2);
  });

  // ── Villain Mode ─────────────────────────────────────────────────────────
  console.log('\n😈 Category 4: Villain Mode');

  await test('Villain', 'the persona is secret: only the judge sees it', () => {
    const { room, startEvents } = makeRoom([GameMod.VILLAIN_MODE]);
    const roundStart = startEvents.find((e) => e.event === 'ROUND_START')!.payload as any;
    assert.strictEqual(roundStart.judgeCharacterCard, null, 'persona broadcast to everyone');
    const judgeUpdate = handUpdateFor(startEvents, room.currentJudgeId!);
    assert.strictEqual(judgeUpdate.assignedCharacterCard?.roleTarget, 'JUDGE');
    assert.ok(
      room.getPublicPlayerList().every((p) => p.activeCharacterCard === null),
      'persona visible in public player list',
    );
  });

  await test('Villain', 'plain Character Cards (no Villain Mode) still show the judge persona publicly', () => {
    const { startEvents } = makeRoom([GameMod.CHARACTER_CARDS]);
    const roundStart = startEvents.find((e) => e.event === 'ROUND_START')!.payload as any;
    assert.ok(roundStart.judgeCharacterCard);
  });

  // ── Double Down = two answers ────────────────────────────────────────────
  console.log('\n🎰 Category 5: Double Down (two answers, +1 on win, −1 if neither wins)');

  /** Room with THE_DOUBLE_DOWN on and pick-1 black card; returns the DD player and the rest. */
  function ddRoom() {
    const { room } = makeRoom([GameMod.THE_DOUBLE_DOWN]);
    room.currentBlackCard!.pickCount = 1;
    const [dd, ...others] = nonJudges(room);
    dd.score = 3;
    return { room, dd, others };
  }

  await test('DoubleDown', 'needs a second answer with the right number of distinct cards', () => {
    const { room, dd } = ddRoom();
    const [a, b] = [dd.hand[0].id, dd.hand[1].id];
    assert.strictEqual(room.submitCards(dd.id, [a], true).length, 0, 'accepted without 2nd answer');
    assert.strictEqual(room.submitCards(dd.id, [a], true, [], [a]).length, 0, 'same card twice');
    assert.strictEqual(room.submitCards(dd.id, [a], true, [], [b, dd.hand[2].id]).length, 0, 'wrong count');
    assert.strictEqual(dd.doubleDownCharges, 1, 'charge spent on a rejected submit');
    assert.ok(room.submitCards(dd.id, [a], true, [], [b]).length > 0);
    assert.strictEqual(dd.doubleDownCharges, 0);
    assert.ok(!dd.hand.some((c) => c.id === a || c.id === b), 'cards still in hand');
  });

  await test('DoubleDown', 'needs at least 1 point (it has to be able to cost one)', () => {
    const { room, dd } = ddRoom();
    dd.score = 0;
    assert.strictEqual(room.submitCards(dd.id, [dd.hand[0].id], true, [], [dd.hand[1].id]).length, 0);
  });

  await test('DoubleDown', 'both answers appear as separate anonymous entries', () => {
    const { room, dd, others } = ddRoom();
    room.submitCards(dd.id, [dd.hand[0].id], true, [], [dd.hand[1].id]);
    for (const p of others) room.submitCards(p.id, [p.hand[0].id]);
    const reveal = room.advanceToDeliberation()[0].payload as any;
    assert.strictEqual(reveal.submissions.length, others.length + 2);
    assert.ok(
      reveal.submissions.every((s: any) => !('isDoubleDown' in s) && !('playerId' in s)),
      'reveal leaks who doubled down',
    );
  });

  for (const which of [0, 1] as const) {
    await test('DoubleDown', `winning with answer ${which + 1} scores exactly +1`, () => {
      const { room, dd, others } = ddRoom();
      const ids = [dd.hand[0].id, dd.hand[1].id];
      room.submitCards(dd.id, [ids[0]], true, [], [ids[1]]);
      for (const p of others) room.submitCards(p.id, [p.hand[0].id]);
      const reveal = room.advanceToDeliberation()[0].payload as any;
      const winning = reveal.submissions.find((s: any) => s.whiteCards[0].id === ids[which]);
      room.judgePickWinner(winning.submissionId);
      assert.strictEqual(dd.score, 4);
    });
  }

  await test('DoubleDown', 'if neither answer wins, the player loses 1 point', () => {
    const { room, dd, others } = ddRoom();
    const ids = [dd.hand[0].id, dd.hand[1].id];
    room.submitCards(dd.id, [ids[0]], true, [], [ids[1]]);
    for (const p of others) room.submitCards(p.id, [p.hand[0].id]);
    const reveal = room.advanceToDeliberation()[0].payload as any;
    const other = reveal.submissions.find((s: any) => !ids.includes(s.whiteCards[0].id));
    room.judgePickWinner(other.submissionId);
    assert.strictEqual(dd.score, 2);
  });

  await test('DoubleDown', 'no cards leak across a Double Down round', () => {
    const { room, dd, others } = ddRoom();
    const total = whiteCardCount(room);
    room.submitCards(dd.id, [dd.hand[0].id], true, [], [dd.hand[1].id]);
    for (const p of others) room.submitCards(p.id, [p.hand[0].id]);
    assert.strictEqual(whiteCardCount(room), total);
    const reveal = room.advanceToDeliberation()[0].payload as any;
    room.judgePickWinner(reveal.submissions[0].submissionId);
    assert.strictEqual(whiteCardCount(room), total, 'white cards leaked');
  });

  await test('DoubleDown', 'Nuclear Option returns both answers to the pool and refunds the Double Down', () => {
    const { room } = makeRoom([GameMod.THE_DOUBLE_DOWN, GameMod.POWERUPS]);
    room.currentBlackCard!.pickCount = 1;
    const [dd, nuker, ...rest] = nonJudges(room);
    dd.score = 2;
    const total = whiteCardCount(room);
    room.submitCards(dd.id, [dd.hand[0].id], true, [], [dd.hand[1].id]);
    for (const p of [nuker, ...rest]) room.submitCards(p.id, [p.hand[0].id]);
    const nuke = createPowerUpCard(PowerUpType.NUCLEAR_OPTION);
    nuker.powerUps.push(nuke);
    room.activatePowerUp(nuker.id, nuke.id);
    room.resolvePendingReaction();
    assert.strictEqual(room.allSubmissions().length, 0);
    assert.strictEqual(whiteCardCount(room), total, 'white cards leaked');
    assert.strictEqual(dd.doubleDownCharges, 1, 'Double Down not refunded');
  });

  // ── Reconnecting mid-round ───────────────────────────────────────────────
  console.log('\n🔌 Category 6: Reconnecting mid-round');

  await test('Reconnect', 'back while cards are still being chosen: you play this round', () => {
    const { room } = makeRoom();
    const p = nonJudges(room)[0];
    room.disconnectPlayer(p.id);
    const back = room.reconnectPlayer('sock-new', p.sessionToken)!;
    assert.strictEqual(back.player.status, 'CONNECTED');
    assert.strictEqual(room.phase, GamePhase.SUBMISSION);
    assert.ok(room.submitCards(p.id, [p.hand[0].id]).length > 0, 'could not play after reconnecting');
  });

  await test('Reconnect', 'the round waits for a player who comes back in time', () => {
    const { room } = makeRoom();
    const [a, b, c] = nonJudges(room);
    room.disconnectPlayer(c.id);
    room.submitCards(a.id, [a.hand[0].id]);
    room.reconnectPlayer('sock-new', c.sessionToken);
    room.submitCards(b.id, [b.hand[0].id]);
    assert.strictEqual(room.phase, GamePhase.SUBMISSION, 'moved on without the returning player');
    room.submitCards(c.id, [c.hand[0].id]);
    assert.strictEqual(room.phase, GamePhase.INTERCEPTION);
  });

  await test('Reconnect', 'back after judging started (without having played): you watch this round', () => {
    const { room } = makeRoom();
    const [a, b, c] = nonJudges(room);
    room.disconnectPlayer(c.id);
    room.submitCards(a.id, [a.hand[0].id]);
    room.submitCards(b.id, [b.hand[0].id]);
    room.advanceToDeliberation();
    const back = room.reconnectPlayer('sock-new', c.sessionToken)!;
    assert.strictEqual(back.player.status, 'SPECTATING');
    playRoundFrom(room);
    assert.strictEqual(c.status, 'CONNECTED', 'not dealt back in next round');
  });

  await test('Reconnect', 'played, then disconnected: your card is still judged and can win', () => {
    const { room } = makeRoom();
    const [a, b] = nonJudges(room);
    room.submitCards(a.id, [a.hand[0].id]);
    const myCard = room.submissions.get(a.id)!.whiteCards[0].id;
    room.disconnectPlayer(a.id);
    room.submitCards(b.id, [b.hand[0].id]);
    for (const p of nonJudges(room)) if (!room.submissions.has(p.id) && p.status === 'CONNECTED') room.submitCards(p.id, [p.hand[0].id]);
    const reveal = room.advanceToDeliberation()[0].payload as any;
    const mine = reveal.submissions.find((s: any) => s.whiteCards[0].id === myCard);
    assert.ok(mine, 'disconnected player’s card missing from the reveal');
    room.judgePickWinner(mine.submissionId);
    assert.strictEqual(a.score, 1);
  });

  // ── Host grace period ────────────────────────────────────────────────────
  console.log('\n👑 Category 7: Host disconnects');

  /** Lobby with 4 players; returns host and the others. */
  function lobby() {
    const room = new GameRoom();
    const ps = Array.from({ length: 4 }, (_, i) => room.addPlayer(`s${i}`, `P${i}`, 'av').player);
    return { room, host: ps[0], others: ps.slice(1) };
  }
  const GRACE = GAME_DEFAULTS.HOST_RECONNECT_GRACE_SECONDS * 1000;

  await test('Host', 'a disconnected host keeps the role during the 30 s grace period', () => {
    const { room, host, others } = lobby();
    room.disconnectPlayer(host.id);
    assert.strictEqual(host.isHost, true);
    assert.ok(others.every((p) => !p.isHost));
    room.transferHostIfAbsent(Date.now() + GRACE - 1000);
    assert.strictEqual(host.isHost, true, 'host lost the role before 30 s');
  });

  await test('Host', 'back within 30 s: still the host', () => {
    const { room, host, others } = lobby();
    room.disconnectPlayer(host.id);
    room.reconnectPlayer('sock-new', host.sessionToken);
    room.transferHostIfAbsent(Date.now() + GRACE + 1000);
    assert.strictEqual(host.isHost, true);
    assert.ok(others.every((p) => !p.isHost));
  });

  await test('Host', 'another player reconnecting during the grace period doesn’t take the role', () => {
    const { room, host, others } = lobby();
    room.disconnectPlayer(others[0].id);
    room.disconnectPlayer(host.id);
    room.reconnectPlayer('sock-x', others[0].sessionToken);
    assert.strictEqual(host.isHost, true);
    assert.strictEqual(others[0].isHost, false);
  });

  await test('Host', 'after 30 s a random connected player becomes host', () => {
    const picked = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const { room, host, others } = lobby();
      others[0].status = PlayerStatus.DISCONNECTED;
      room.disconnectPlayer(host.id);
      const ev = room.transferHostIfAbsent(Date.now() + GRACE + 1000);
      const newHost = [...room.players.values()].filter((p) => p.isHost);
      assert.strictEqual(newHost.length, 1, 'there must be exactly one host');
      assert.notStrictEqual(newHost[0].id, host.id);
      assert.notStrictEqual(newHost[0].id, others[0].id, 'a disconnected player became host');
      assert.ok(ev.some((e) => e.event === 'HOST_CHANGED'));
      picked.add(newHost[0].id === others[1].id ? 'a' : 'b');
    }
    assert.strictEqual(picked.size, 2, 'the new host is not random');
  });

  await test('Host', 'the old host returning after the handover is a normal player', () => {
    const { room, host } = lobby();
    room.disconnectPlayer(host.id);
    room.transferHostIfAbsent(Date.now() + GRACE + 1000);
    room.reconnectPlayer('sock-new', host.sessionToken);
    assert.strictEqual(host.isHost, false);
    assert.strictEqual([...room.players.values()].filter((p) => p.isHost).length, 1);
  });

  await test('Host', 'a host who leaves on purpose hands over at once', () => {
    const { room } = makeRoom();
    const host = [...room.players.values()].find((p) => p.isHost)!;
    room.leavePlayer(host.id, 'left');
    const hosts = [...room.players.values()].filter((p) => p.isHost);
    assert.strictEqual(hosts.length, 1);
    assert.notStrictEqual(hosts[0].id, host.id);
  });

  const failed = results.filter((r) => !r).length;
  console.log('\n============================================================');
  console.log(`📊 HOUSE RULES SUMMARY: ${results.length - failed} PASSED, ${failed} FAILED (TOTAL: ${results.length})`);
  console.log('============================================================\n');
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});

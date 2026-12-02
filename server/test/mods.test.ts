// =============================================================================
// mods.test.ts — Owner rulings D3–D13 (2 Dec 2026), see docs/ROADMAP.md
//
// Reaction windows and NOPE! (D4, D8), the objection pause (D5), Hand
// Shackle (D6), Cone of Shame (D7), The Traitor (D9), Last Man Standing (D10),
// Unhinged Debate (D12), first to X points (D3), Black Market shelved (D13),
// plus one socket test that the NOPE! window resolves on its own.
// =============================================================================

import assert from 'node:assert';
import http from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { io as ClientSocket, type Socket as ClientSock } from 'socket.io-client';
import { GameMod, GamePhase, PowerUpType, GAME_DEFAULTS } from '@ras/shared';
import { GameRoom, createPowerUpCard, roomManager } from '../src/engine';
import type { GameEvent, InternalPlayer } from '../src/engine';
import { registerSocketHandlers, __setTimerScaleForTests } from '../src/socketHandler';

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

function makeRoom(mods: GameMod[] = [], extra: Record<string, unknown> = {}, players = 4) {
  const room = new GameRoom({ activeMods: mods, ...extra });
  room.loadCards(
    Array.from({ length: 40 }, (_, i) => ({ id: `b${i}`, text: 'Why _______?', pickCount: 1 })),
    Array.from({ length: 400 }, (_, i) => ({ id: `w${i}`, text: `White ${i}` })),
  );
  const ps = Array.from({ length: players }, (_, i) => room.addPlayer(`s${i}`, `P${i}`, 'av').player);
  room.startGame();
  return { room, ps };
}
const nonJudges = (room: GameRoom) => [...room.players.values()].filter((p) => p.id !== room.currentJudgeId);
const give = (p: InternalPlayer, type: PowerUpType) => {
  const card = createPowerUpCard(type);
  p.powerUps.push(card);
  return card;
};
function submitAll(room: GameRoom) {
  for (const p of nonJudges(room)) room.submitCards(p.id, [p.hand[0].id]);
}
function revealIds(room: GameRoom): string[] {
  return (room.advanceToDeliberation()[0].payload as any).submissions.map((s: any) => s.submissionId);
}
const eventsTo = (events: GameEvent[], name: string) => events.filter((e) => e.event === name).map((e) => e.target);

async function run() {
  console.log('\n============================================================');
  console.log('🧩 RUNNING MODS SUITE (owner rulings D3–D13)');
  console.log('============================================================\n');

  // ── D4 / D8: Steal + NOPE! ───────────────────────────────────────────────
  console.log('🧲 Category 1: Steal Your Answer and NOPE!');

  await test('Steal', 'only the victim (and the thief) see the window; the victim is never told who', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    submitAll(room);
    const [thief, victim, bystander] = nonJudges(room);
    const steal = give(thief, PowerUpType.STEAL_YOUR_ANSWER);
    const ev = room.activatePowerUp(thief.id, steal.id, victim.id);
    assert.deepStrictEqual(eventsTo(ev, 'REACTION_WINDOW').sort(), [thief.id, victim.id].sort());
    const view = room.buildSnapshot(victim.id).reaction!;
    assert.strictEqual(view.role, 'TARGET');
    assert.strictEqual(view.powerUpType, PowerUpType.STEAL_YOUR_ANSWER);
    assert.ok(!JSON.stringify(view).includes(thief.id), 'the victim learned who stole');
    assert.strictEqual(room.buildSnapshot(bystander.id).reaction, null, 'a bystander saw a secret steal');
    assert.ok(view.endsAt - Date.now() <= GAME_DEFAULTS.REACTION_WINDOW_SECONDS * 1000);
  });

  await test('Steal', 'the victim can NOPE! it: nothing is swapped and both cards are spent', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    submitAll(room);
    const [thief, victim] = nonJudges(room);
    const before = room.submissions.get(victim.id)!.whiteCards[0].id;
    thief.powerUps = []; // starting power-ups are random (and can include a NOPE!)
    victim.powerUps = [];
    const steal = give(thief, PowerUpType.STEAL_YOUR_ANSWER);
    give(victim, PowerUpType.NOPE);
    room.activatePowerUp(thief.id, steal.id, victim.id);
    assert.strictEqual(room.buildSnapshot(victim.id).reaction!.canNope, true);
    assert.ok(room.playNope(victim.id, room.pendingReaction!.id).length > 0);
    const ev = room.resolvePendingReaction();
    assert.ok(ev.some((e) => e.event === 'POWERUP_CANCELLED'));
    assert.strictEqual(room.submissions.get(victim.id)!.whiteCards[0].id, before, 'answer was swapped anyway');
    assert.ok(!thief.powerUps.some((c) => c.id === steal.id), 'steal card not spent');
    assert.ok(!victim.powerUps.some((c) => c.type === PowerUpType.NOPE), 'NOPE! card not spent');
  });

  await test('NOPE!', 'a NOPE! can be NOPE’d (odd count cancels), and you can’t NOPE! your own card', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    submitAll(room);
    const [thief, victim] = nonJudges(room);
    const victimCard = room.submissions.get(victim.id)!.whiteCards[0].id;
    thief.powerUps = [];
    victim.powerUps = [];
    const steal = give(thief, PowerUpType.STEAL_YOUR_ANSWER);
    give(thief, PowerUpType.NOPE);
    give(victim, PowerUpType.NOPE);
    room.activatePowerUp(thief.id, steal.id, victim.id);
    const id = room.pendingReaction!.id;
    assert.strictEqual(room.playNope(thief.id, id).length, 0, 'thief NOPE’d their own card');
    room.playNope(victim.id, id); // 1 NOPE!: cancelled
    assert.strictEqual(room.buildSnapshot(thief.id).reaction!.cancelled, true);
    assert.strictEqual(room.buildSnapshot(thief.id).reaction!.canNope, true, 'thief should be able to answer');
    room.playNope(thief.id, id); // 2 NOPE!s: back on
    room.resolvePendingReaction();
    assert.strictEqual(room.submissions.get(thief.id)!.whiteCards[0].id, victimCard, 'steal should have gone through');
  });

  await test('Steal', 'works after the reveal, keeps every answer in place, and the judge waits for the window', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    submitAll(room);
    const order = revealIds(room);
    const [thief, victim] = nonJudges(room);
    const steal = give(thief, PowerUpType.STEAL_YOUR_ANSWER);
    room.activatePowerUp(thief.id, steal.id, victim.id);
    assert.strictEqual(room.judgePickWinner(order[0]).length, 0, 'judge picked during the window');
    room.resolvePendingReaction();
    const snap = room.buildSnapshot(room.currentJudgeId!);
    assert.deepStrictEqual(snap.revealedSubmissions!.map((s) => s.submissionId), order, 'answers moved');
    room.judgePickWinner(order[0]);
    assert.strictEqual(room.phase, GamePhase.VERDICT_AND_VETO, 'judge could not pick after the window');
  });

  await test('Steal', 'can’t be played once the judge has decided', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    submitAll(room);
    const ids = revealIds(room);
    room.judgePickWinner(ids[0]); // POWERUPS → objection pause (VERDICT_AND_VETO)
    assert.strictEqual(room.phase, GamePhase.VERDICT_AND_VETO);
    const [thief, victim] = nonJudges(room);
    const steal = give(thief, PowerUpType.STEAL_YOUR_ANSWER);
    assert.strictEqual(room.activatePowerUp(thief.id, steal.id, victim.id).length, 0);
  });

  await test('NOPE!', 'public cards can be NOPE’d by anyone else; self-only cards are instant', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    submitAll(room);
    const [nuker, other] = nonJudges(room);
    const nuke = give(nuker, PowerUpType.NUCLEAR_OPTION);
    give(room.players.get(room.currentJudgeId!)!, PowerUpType.NOPE);
    room.advanceToDeliberation; // still INTERCEPTION: the Nuke's window
    const ev = room.activatePowerUp(nuker.id, nuke.id);
    assert.strictEqual(eventsTo(ev, 'REACTION_WINDOW').length, room.players.size, 'public window goes to all');
    assert.strictEqual(room.buildSnapshot(other.id).reaction!.role, 'WITNESS');
    assert.ok(room.playNope(room.currentJudgeId!, room.pendingReaction!.id).length > 0, 'the judge can NOPE! too');
    room.resolvePendingReaction();
    assert.strictEqual(room.phase, GamePhase.INTERCEPTION, 'nuke went off despite the NOPE!');

    const mull = give(other, PowerUpType.CARD_MULLIGAN);
    room.activatePowerUp(other.id, mull.id);
    assert.strictEqual(room.pendingReaction, null, 'a self-only card opened a window');
  });

  await test('NOPE!', 'only one card at a time; a card that can no longer apply is returned', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    submitAll(room);
    const [a, b] = nonJudges(room);
    const ko = give(a, PowerUpType.HAND_KNOCKOUT);
    const emp = give(b, PowerUpType.EMP_JAMMER);
    // Hand Knockout is a SUBMISSION-phase card; we're in INTERCEPTION → refused.
    assert.strictEqual(room.activatePowerUp(a.id, ko.id).length, 0);
    const nuke = give(a, PowerUpType.NUCLEAR_OPTION);
    room.activatePowerUp(a.id, nuke.id);
    assert.strictEqual(room.activatePowerUp(b.id, emp.id).length, 0, 'second card during a window');
    room.advanceToDeliberation(); // the game moved on before the window closed
    room.resolvePendingReaction();
    assert.ok(a.powerUps.some((c) => c.id === nuke.id), 'fizzled card not returned');
  });

  // ── D5: objection pause ──────────────────────────────────────────────────
  console.log('\n🔄 Category 2: Objection pause (D5)');

  await test('Reverse', 'with Power-Ups on, every verdict pauses (even if nobody holds a Reverse Card)', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    for (const p of room.players.values()) p.powerUps = [];
    submitAll(room);
    room.judgePickWinner(revealIds(room)[0]);
    assert.strictEqual(room.phase, GamePhase.VERDICT_AND_VETO);
  });

  await test('Reverse', 'vanilla rooms have no pause', () => {
    const { room } = makeRoom();
    submitAll(room);
    room.judgePickWinner(revealIds(room)[0]);
    assert.strictEqual(room.phase, GamePhase.ROUND_RESULTS);
  });

  // ── D6 / D7: Hand Shackle & Cone of Shame ────────────────────────────────
  console.log('\n⛓️ Category 3: Hand Shackle and Cone of Shame');

  function finishRound(room: GameRoom) {
    if (room.phase === GamePhase.SUBMISSION) submitAll(room);
    if (room.phase === GamePhase.INTERCEPTION) room.advanceToDeliberation();
    room.judgePickWinner(room.allSubmissions()[0].submissionId);
    if (room.phase === GamePhase.VERDICT_AND_VETO) room.resolveVerdict();
    room.advanceFromResults();
  }

  await test('Shackle', 'one card fewer for exactly 2 rounds, then the hand comes back', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    const [a, b] = nonJudges(room);
    const shackle = give(a, PowerUpType.HAND_SHACKLE);
    room.activatePowerUp(a.id, shackle.id, b.id);
    room.resolvePendingReaction();
    const sizes: number[] = [];
    for (let r = 0; r < 3; r++) {
      finishRound(room);
      sizes.push(room.toPublicPlayer(b).handSize);
    }
    assert.deepStrictEqual(sizes, [6, 6, 7]);
  });

  await test('Cone', 'brands the target (visible to all) until the end of next round, and costs a point', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    const [a, b] = nonJudges(room);
    b.score = 2;
    const cone = give(a, PowerUpType.CONE_OF_SHAME);
    room.activatePowerUp(a.id, cone.id, b.id);
    const ev = room.resolvePendingReaction();
    const shout = ev.find((e) => e.event === 'POWERUP_TRIGGERED')!;
    assert.strictEqual(shout.target, 'all');
    assert.strictEqual((shout.payload as any).targetPlayerId, b.id);
    assert.strictEqual((shout.payload as any).audioCue, 'SFX_EMBARRASSED');
    assert.strictEqual((shout.payload as any).activatedByPlayerId, undefined, 'who did it was revealed');
    assert.strictEqual(b.score, 1);
    const coneOn = () => room.buildSnapshot(a.id).players.find((p) => p.id === b.id)!.hasCone;
    assert.strictEqual(coneOn(), true);
    finishRound(room);
    assert.strictEqual(coneOn(), true, 'cone gone too early');
    finishRound(room);
    assert.strictEqual(coneOn(), false, 'cone stayed too long');
  });

  // ── D9: The Traitor ──────────────────────────────────────────────────────
  console.log('\n🕵️ Category 4: The Traitor (D9)');

  function traitorRound(accuseTraitor: number) {
    const { room } = makeRoom([GameMod.THE_TRAITOR], {}, 5);
    const traitorId = [...room.players.values()].find((p) => p.activeCharacterCard?.type === 'THE_TRAITOR')!.id;
    const traitor = room.players.get(traitorId)!;
    traitor.score = 2;
    submitAll(room);
    assert.strictEqual(room.accuse(nonJudges(room)[0].id, traitorId).length, 0); // too early: not deliberating
    const ids = revealIds(room);
    const accusers = nonJudges(room).filter((p) => p.id !== traitorId);
    accusers.forEach((p, i) => {
      const other = nonJudges(room).find((q) => q.id !== p.id && q.id !== traitorId)!;
      room.accuse(p.id, i < accuseTraitor ? traitorId : other.id);
    });
    const notTraitorsCard = ids.find((id) => room.allSubmissions().find((s) => s.submissionId === id)!.playerId !== traitorId)!;
    room.judgePickWinner(notTraitorsCard);
    return { room, traitor };
  }

  await test('Traitor', 'caught by a majority of accusations: loses a point, and is revealed', () => {
    const { room, traitor } = traitorRound(2); // 2 of 3 accusers
    assert.strictEqual(traitor.score, 1);
    assert.deepStrictEqual(room.lastRoundResult?.traitor?.caught, true);
  });

  await test('Traitor', 'not caught: gains a point', () => {
    const { room, traitor } = traitorRound(1); // 1 of 3
    assert.strictEqual(traitor.score, 3);
    assert.strictEqual(room.lastRoundResult?.traitor?.caught, false);
  });

  // ── D10: Last Man Standing ───────────────────────────────────────────────
  console.log('\n🎯 Category 5: Last Man Standing (D10)');

  await test('LMS', 'ties at the bottom go to whoever played latest; the judge is never struck', () => {
    const { room } = makeRoom([GameMod.LAST_MAN_STANDING]);
    const judge = room.players.get(room.currentJudgeId!)!;
    judge.score = -0; // the judge also sits at the bottom
    const order = nonJudges(room);
    for (const p of order) p.score = 0;
    for (const p of order) room.submitCards(p.id, [p.hand[0].id]); // last in `order` plays last
    const ids = revealIds(room);
    const winner = room.allSubmissions().find((s) => s.playerId === order[0].id)!;
    room.judgePickWinner(winner.submissionId);
    void ids;
    assert.strictEqual(room.lastRoundResult?.strike?.playerId, order[order.length - 1].id);
    assert.strictEqual(judge.strikes, 0);
  });

  // ── D12: Unhinged Debate ─────────────────────────────────────────────────
  console.log('\n🎙️ Category 6: Unhinged Debate (D12)');

  await test('Debate', 'the pick is contested first; the judge can switch to another answer', () => {
    const { room } = makeRoom([GameMod.UNHINGED_DEBATE]);
    submitAll(room);
    const ids = revealIds(room);
    room.judgePickWinner(ids[0]);
    assert.strictEqual(room.phase, GamePhase.DEBATE);
    assert.strictEqual(room.buildSnapshot(nonJudges(room)[0].id).debate?.submissionId, ids[0]);
    room.debateVerdict(ids[1]);
    const won = room.allSubmissions().find((s) => s.submissionId === ids[1])!;
    assert.strictEqual(room.lastRoundResult?.winnerPlayerId, won.playerId);
  });

  await test('Debate', 'if the judge doesn’t decide, the original pick stands', () => {
    const { room } = makeRoom([GameMod.UNHINGED_DEBATE]);
    submitAll(room);
    const ids = revealIds(room);
    room.judgePickWinner(ids[0]);
    room.debateVerdict(null);
    const won = room.allSubmissions().find((s) => s.submissionId === ids[0])!;
    assert.strictEqual(room.lastRoundResult?.winnerPlayerId, won.playerId);
  });

  // ── D3 / D13 ─────────────────────────────────────────────────────────────
  console.log('\n🏁 Category 7: First to X points (D3), Black Market shelved (D13)');

  await test('PointsToWin', 'the game ends after the results once someone reaches the target', () => {
    const { room } = makeRoom([], { pointsToWin: 3, maxRounds: 20 });
    for (const p of nonJudges(room)) p.score = 2;
    submitAll(room);
    room.judgePickWinner(revealIds(room)[0]);
    assert.strictEqual(room.phase, GamePhase.ROUND_RESULTS, 'results are still shown first');
    room.advanceFromResults();
    assert.strictEqual(room.phase, GamePhase.GAME_OVER);
  });

  await test('PointsToWin', 'off by default (0), and bounded', () => {
    assert.strictEqual(new GameRoom().settings.pointsToWin, 0);
    assert.strictEqual(new GameRoom({ pointsToWin: 999 } as any).settings.pointsToWin, 50);
  });

  await test('BlackMarket', 'can’t be switched on (coming later)', () => {
    const room = new GameRoom({ activeMods: [GameMod.BLACK_MARKET, GameMod.SPEEDRUN] });
    assert.deepStrictEqual(room.settings.activeMods, [GameMod.SPEEDRUN]);
    room.updateSettings({ activeMods: [GameMod.BLACK_MARKET] });
    assert.deepStrictEqual(room.settings.activeMods, []);
  });

  await test('Streak', 'wins in a row count up; judging keeps a streak; losing resets it', () => {
    const { room } = makeRoom([], { maxRounds: 12 });
    const star = nonJudges(room)[0];
    const round = (starWins: boolean) => {
      submitAll(room);
      revealIds(room);
      const subs = room.allSubmissions();
      const pick = subs.find((s) => (s.playerId === star.id) === starWins) ?? subs[0];
      room.judgePickWinner(pick.submissionId);
      room.advanceFromResults();
    };
    let expected = 0;
    for (let i = 0; i < 4; i++) {
      if (room.currentJudgeId !== star.id) expected++;
      round(true);
      assert.strictEqual(star.winStreak, expected, `round ${i + 1}`);
    }
    const seen = room.buildSnapshot(star.id).players.find((p) => p.id === star.id)!;
    assert.strictEqual(seen.winStreak, expected, 'the streak is public');
    while (room.currentJudgeId === star.id) round(true);
    round(false);
    assert.strictEqual(star.winStreak, 0, 'a loss resets the streak');
  });

  // ── TV screen (M8): the public table only ────────────────────────────────
  console.log('\n📺 Category 8: TV screen table (M8)');

  await test('TV', 'the table has no hands, no "you" and no secret roles', () => {
    const { room } = makeRoom([GameMod.THE_TRAITOR]);
    const table = room.buildTableSnapshot();
    const json = JSON.stringify(table);
    assert.ok(!('you' in table), 'table has a "you"');
    for (const p of room.players.values()) {
      for (const c of p.hand) assert.ok(!json.includes(c.id), `hand card ${c.id} leaked to the table`);
    }
    assert.ok(!json.includes('"isSecret":true'), 'a secret role leaked to the table');
    assert.strictEqual(table.players.length, 4);
  });

  await test('TV', 'a public card shows on the table; a secret Steal does not', () => {
    {
      const { room } = makeRoom([GameMod.POWERUPS]);
      submitAll(room);
      assert.strictEqual(room.phase, GamePhase.INTERCEPTION);
      const [a] = nonJudges(room);
      const nuke = give(a, PowerUpType.NUCLEAR_OPTION);
      room.activatePowerUp(a.id, nuke.id);
      assert.ok(room.pendingReaction, 'no window for the nuke');
      const r = room.buildTableSnapshot().reaction;
      assert.ok(r && r.powerUpType === PowerUpType.NUCLEAR_OPTION && !r.cancelled);
      assert.ok(!JSON.stringify(r).includes(a.id), 'the table names who played it');
    }
    {
      const { room } = makeRoom([GameMod.POWERUPS]);
      submitAll(room);
      const [thief, victim] = nonJudges(room);
      const steal = give(thief, PowerUpType.STEAL_YOUR_ANSWER);
      room.activatePowerUp(thief.id, steal.id, victim.id);
      assert.ok(room.pendingReaction, 'no window for the steal');
      assert.strictEqual(room.buildTableSnapshot().reaction, null, 'the TV gave the Steal away');
      assert.strictEqual(room.buildSnapshot(victim.id).reaction?.role, 'TARGET');
    }
  });

  // ── Socket: the NOPE! window closes on its own ───────────────────────────
  console.log('\n🌐 Category 9: Socket');

  const PORT = 3095;
  const httpServer = http.createServer();
  const io = new SocketIOServer(httpServer);
  registerSocketHandlers(io as any);
  await new Promise<void>((r) => httpServer.listen(PORT, '127.0.0.1', () => r()));

  await test('Socket', 'a Steal resolves when its window closes; the judge is told to wait meanwhile', async () => {
    __setTimerScaleForTests(0.02); // 5 s window → 0.1 s
    try {
      const url = `http://127.0.0.1:${PORT}`;
      const socks: ClientSock[] = await Promise.all(
        [0, 1, 2].map(
          () =>
            new Promise<ClientSock>((resolve) => {
              const c = ClientSocket(url, { reconnection: false, transports: ['websocket'] });
              c.on('connect', () => resolve(c));
            }),
        ),
      );
      const created: any = await new Promise((r) => {
        socks[0].once('ROOM_CREATED', r);
        socks[0].emit('CREATE_ROOM', {
          hostPlayerName: 'A',
          avatarId: 'a',
          settings: { selectedDeckIds: ['deck_us'], activeMods: [GameMod.POWERUPS] },
        });
      });
      for (const [i, s] of socks.slice(1).entries()) {
        await new Promise((r) => {
          s.once('ROOM_JOINED', r);
          s.emit('JOIN_ROOM', { roomCode: created.roomCode, playerName: `P${i}`, avatarId: 'a', isHostScreen: false });
        });
      }
      const room = roomManager.getRoom(created.roomCode)!;
      socks[0].emit('START_GAME');
      await new Promise((r) => setTimeout(r, 150));
      room.currentBlackCard!.pickCount = 1;
      for (const p of nonJudges(room)) room.submitCards(p.id, [p.hand[0].id]);
      room.advanceToDeliberation();
      const [thief, victim] = nonJudges(room);
      const steal = give(thief, PowerUpType.STEAL_YOUR_ANSWER);
      const thiefSock = socks[[...room.players.keys()].indexOf(thief.id)];
      const judgeSock = socks[[...room.players.keys()].indexOf(room.currentJudgeId!)];

      thiefSock.emit('ACTIVATE_POWERUP', { powerUpId: steal.id, targetPlayerId: victim.id });
      await new Promise((r) => setTimeout(r, 30));
      assert.ok(room.pendingReaction, 'no reaction window opened');
      const wait: any = await new Promise((r) => {
        judgeSock.once('ERROR', r);
        judgeSock.emit('JUDGE_PICK_WINNER', { submissionId: room.allSubmissions()[0].submissionId });
      });
      assert.strictEqual(wait.code, 'WAIT_FOR_REACTION');
      await new Promise((r) => setTimeout(r, 400));
      assert.strictEqual(room.pendingReaction, null, 'the window never closed');
      socks.forEach((s) => s.disconnect());
    } finally {
      __setTimerScaleForTests(1);
    }
  });

  await test('Socket', 'a TV screen watches the table without taking a seat', async () => {
    const url = `http://127.0.0.1:${PORT}`;
    const connectOne = () =>
      new Promise<ClientSock>((resolve) => {
        const c = ClientSocket(url, { reconnection: false, transports: ['websocket'] });
        c.on('connect', () => resolve(c));
      });
    const socks = await Promise.all([0, 1, 2].map(connectOne));
    const tv = await connectOne();
    const created: any = await new Promise((r) => {
      socks[0].once('ROOM_CREATED', r);
      socks[0].emit('CREATE_ROOM', { hostPlayerName: 'A', avatarId: 'a', settings: { selectedDeckIds: ['deck_us'] } });
    });
    const code = created.roomCode;

    const joined: any = await new Promise((r) => {
      tv.once('SCREEN_JOINED', r);
      tv.emit('JOIN_ROOM', { roomCode: code, playerName: '', avatarId: 'a', isHostScreen: true });
    });
    assert.strictEqual(joined.roomCode, code);

    for (const [i, s] of socks.slice(1).entries()) {
      await new Promise((r) => {
        s.once('ROOM_JOINED', r);
        s.emit('JOIN_ROOM', { roomCode: code, playerName: `P${i}`, avatarId: 'a', isHostScreen: false });
      });
    }
    const room = roomManager.getRoom(code)!;
    assert.strictEqual(room.players.size, 3, 'the screen took a seat');

    // Starting the game reaches the TV as a table, not a player's snapshot.
    const tables: any[] = [];
    tv.on('TABLE_SYNC', (t) => tables.push(t));
    let tvGotPlayerState = false;
    tv.on('STATE_SYNC', () => (tvGotPlayerState = true));
    socks[0].emit('START_GAME');
    await new Promise((r) => setTimeout(r, 200));
    const last = tables.at(-1);
    assert.ok(last && last.phase === 'SUBMISSION', `TV phase: ${last?.phase}`);
    assert.ok(!('you' in last), 'the TV got a "you"');
    assert.strictEqual(tvGotPlayerState, false, 'the TV got a player snapshot');
    const json = JSON.stringify(last);
    for (const p of room.players.values()) {
      for (const c of p.hand) assert.ok(!json.includes(c.id), 'a hand card reached the TV');
    }

    // A screen can't also sit down as a player.
    const err: any = await new Promise((r) => {
      tv.once('ERROR', r);
      tv.emit('JOIN_ROOM', { roomCode: code, playerName: 'Sneaky', avatarId: 'a', isHostScreen: false });
    });
    assert.strictEqual(err.code, 'ALREADY_IN_ROOM');

    // Unplugging the TV changes nothing for the players.
    tv.disconnect();
    await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(room.players.size, 3);
    assert.strictEqual(room.phase, GamePhase.SUBMISSION);
    socks.forEach((s) => s.disconnect());
  });

  await test('Socket', 'a password-protected room asks the TV for the password', async () => {
    const url = `http://127.0.0.1:${PORT}`;
    const host = ClientSocket(url, { reconnection: false, transports: ['websocket'] });
    const tv = ClientSocket(url, { reconnection: false, transports: ['websocket'] });
    const created: any = await new Promise((r) => {
      host.once('ROOM_CREATED', r);
      host.emit('CREATE_ROOM', {
        hostPlayerName: 'A',
        avatarId: 'a',
        settings: { selectedDeckIds: ['deck_us'], password: 'hunter2' },
      });
    });
    const wrong: any = await new Promise((r) => {
      tv.once('ERROR', r);
      tv.emit('JOIN_ROOM', { roomCode: created.roomCode, playerName: '', avatarId: 'a', isHostScreen: true });
    });
    assert.strictEqual(wrong.code, 'WRONG_PASSWORD');
    const ok: any = await new Promise((r) => {
      tv.once('TABLE_SYNC', r);
      tv.emit('JOIN_ROOM', {
        roomCode: created.roomCode,
        playerName: '',
        avatarId: 'a',
        isHostScreen: true,
        password: 'hunter2',
      });
    });
    assert.strictEqual(ok.phase, 'LOBBY');
    assert.strictEqual(ok.settings.password, undefined, 'the password itself reached the TV');
    host.disconnect();
    tv.disconnect();
  });

  await new Promise<void>((r) => {
    io.close();
    httpServer.close(() => r());
  });

  const failed = results.filter((r) => !r).length;
  console.log('\n============================================================');
  console.log(`📊 MODS SUMMARY: ${results.length - failed} PASSED, ${failed} FAILED (TOTAL: ${results.length})`);
  console.log('============================================================\n');
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});

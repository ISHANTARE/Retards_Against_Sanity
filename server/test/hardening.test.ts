// =============================================================================
// hardening.test.ts — Regression tests for the Dec 2026 hardening sprint
//
// Each test pins down a bug found in docs/REVIEW_NOTES.md (§1–§2) so it can't
// come back: payload validation, unguessable IDs, reconnect handling, settings
// bounds, AFK judge timers, and the broken power-ups.
// =============================================================================

import assert from 'node:assert';
import http from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { io as ClientSocket, type Socket as ClientSock } from 'socket.io-client';
import { GameMod, GamePhase, PowerUpType, PlayerStatus } from '@ras/shared';
import {
  GameRoom,
  createPowerUpCard,
  drawRandomPowerUp,
  drawRandomCharacterCard,
  roomManager,
} from '../src/engine';
import { registerSocketHandlers, __setLimitsForTests, __setTimerScaleForTests } from '../src/socketHandler';

// ─── Harness ─────────────────────────────────────────────────────────────────

const results: Array<{ name: string; passed: boolean }> = [];

async function test(category: string, name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`  ✓ [${category}] ${name}`);
  } catch (err: any) {
    results.push({ name, passed: false });
    console.error(`  ✗ [${category}] ${name}`);
    console.error(`    -> ${err?.stack ?? err}`);
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function makeRoom(mods: GameMod[] = [], players = 4) {
  const room = new GameRoom({ activeMods: mods });
  room.loadCards(
    Array.from({ length: 30 }, (_, i) => ({ id: `b${i}`, text: 'Why _______?', pickCount: 1 })),
    Array.from({ length: 300 }, (_, i) => ({ id: `w${i}`, text: `White ${i}` })),
  );
  const ps = Array.from({ length: players }, (_, i) => room.addPlayer(`s${i}`, `P${i}`, 'av').player);
  room.startGame();
  return { room, ps };
}

/** Total white cards anywhere in the room — must never change (no card leaks). */
function whiteCardCount(room: GameRoom): number {
  let n = room.cardPool.totalWhite;
  for (const p of room.players.values()) n += p.hand.length;
  for (const s of room.allSubmissions()) n += s.whiteCards.length;
  return n;
}

function submitAll(room: GameRoom) {
  for (const p of room.players.values()) {
    if (p.id !== room.currentJudgeId) room.submitCards(p.id, [p.hand[0].id]);
  }
}

function nonJudges(room: GameRoom) {
  return [...room.players.values()].filter((p) => p.id !== room.currentJudgeId);
}

// ─── Socket helpers ──────────────────────────────────────────────────────────

const PORT = 3097;
const URL = `http://127.0.0.1:${PORT}`;

function connect(): Promise<ClientSock> {
  const s = ClientSocket(URL, { reconnection: false, transports: ['websocket'] });
  return new Promise((resolve) => s.on('connect', () => resolve(s)));
}

function once<T = any>(s: ClientSock, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), timeoutMs);
    s.once(event, (payload: T) => {
      clearTimeout(t);
      resolve(payload);
    });
  });
}

async function createRoom(host: ClientSock, settings: Record<string, unknown> = {}) {
  const created = once<any>(host, 'ROOM_CREATED');
  host.emit('CREATE_ROOM', {
    hostPlayerName: 'Host',
    avatarId: 'av',
    settings: { selectedDeckIds: ['deck_us'], ...settings },
  });
  return created;
}

async function joinRoom(s: ClientSock, roomCode: string, name: string, reconnectToken?: string) {
  const joined = once<any>(s, 'ROOM_JOINED');
  s.emit('JOIN_ROOM', { roomCode, playerName: name, avatarId: 'av', isHostScreen: false, reconnectToken });
  return joined;
}

// =============================================================================

async function run() {
  console.log('\n============================================================');
  console.log('🛡️  RUNNING HARDENING REGRESSION SUITE');
  console.log('============================================================\n');

  // ── 1. Unguessable identifiers ───────────────────────────────────────────
  console.log('🔐 Category 1: Identifiers');

  await test('IDs', 'session tokens are long random strings, not timestamp+counter', () => {
    const { ps } = makeRoom();
    const tokens = ps.map((p) => p.sessionToken);
    for (const t of tokens) {
      assert.ok(t.length >= 32, `token too short: ${t}`);
      assert.ok(!/^sess_[a-z0-9]+_\d+$/.test(t), `token looks sequential: ${t}`);
    }
    assert.strictEqual(new Set(tokens).size, tokens.length);
  });

  await test('IDs', 'submission IDs do not reveal submit order', () => {
    let recovered = 0;
    for (let i = 0; i < 20; i++) {
      const { room } = makeRoom([], 6);
      const order: string[] = [];
      for (const p of nonJudges(room)) {
        room.submitCards(p.id, [p.hand[0].id]);
        order.push(p.id);
      }
      const ev = room.advanceToDeliberation();
      const ids = (ev[0].payload as any).submissions.map((s: any) => s.submissionId).sort();
      const owners = ids.map(
        (sid: string) => [...room.submissions.values()].find((s) => s.submissionId === sid)!.playerId,
      );
      if (JSON.stringify(owners) === JSON.stringify(order)) recovered++;
    }
    // With random IDs, sorting recovers the order of 5 submitters ~1/120 of the time.
    assert.ok(recovered <= 2, `submit order recovered in ${recovered}/20 rooms`);
  });

  // ── 2. Settings bounds ───────────────────────────────────────────────────
  console.log('\n📏 Category 2: Settings bounds (engine defence in depth)');

  await test('Settings', 'NaN / huge numeric settings fall back to safe values', () => {
    const room = new GameRoom({
      maxRounds: NaN,
      turnTimerSeconds: 1e10,
      handSize: 1e6,
      maxPlayers: Infinity,
      defenseTimerSeconds: -5,
    } as any);
    assert.ok(Number.isFinite(room.settings.maxRounds) && room.settings.maxRounds >= 1);
    assert.ok(room.settings.turnTimerSeconds <= 300);
    assert.ok(room.settings.handSize <= 15);
    assert.ok(room.settings.maxPlayers <= 12);
    assert.ok(room.settings.defenseTimerSeconds >= 5);
  });

  await test('Settings', 'auction wager of NaN cannot poison a score', () => {
    const { room } = makeRoom([GameMod.THE_AUCTION]);
    const p = nonJudges(room)[0];
    p.score = 2;
    submitAll(room);
    room.placeAuctionWager(p.id, NaN);
    const ev = room.advanceToDeliberation();
    const sid = (ev[0].payload as any).submissions[0].submissionId;
    room.judgePickWinner(sid);
    assert.ok(Number.isFinite(p.score), `score became ${p.score}`);
  });

  // ── 3. Power-ups ─────────────────────────────────────────────────────────
  console.log('\n⚡ Category 3: Power-ups');

  await test('PowerUps', 'Nuclear Option conserves cards and announces the restarted round', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    submitAll(room);
    const before = whiteCardCount(room);
    const user = nonJudges(room)[0];
    const nuke = createPowerUpCard(PowerUpType.NUCLEAR_OPTION);
    user.powerUps.push(nuke);
    room.activatePowerUp(user.id, nuke.id);
    const ev = room.resolvePendingReaction(); // public card: resolves after its NOPE! window
    assert.strictEqual(room.phase, GamePhase.SUBMISSION);
    assert.strictEqual(room.submissions.size, 0);
    assert.strictEqual(whiteCardCount(room), before, 'white cards leaked');
    assert.ok(ev.some((e) => e.event === 'ROUND_START'), 'clients were not told the round restarted');
  });

  await test('PowerUps', 'Steal Your Answer swaps submissions without losing cards', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    submitAll(room);
    const before = whiteCardCount(room);
    const [thief, victim] = nonJudges(room);
    const thiefCards = room.submissions.get(thief.id)!.whiteCards.map((c) => c.id);
    const victimCards = room.submissions.get(victim.id)!.whiteCards.map((c) => c.id);
    const steal = createPowerUpCard(PowerUpType.STEAL_YOUR_ANSWER);
    thief.powerUps.push(steal);
    room.activatePowerUp(thief.id, steal.id, victim.id);
    room.resolvePendingReaction(); // the victim didn't NOPE! it (D4)
    assert.strictEqual(room.submissions.size, 3);
    assert.strictEqual(whiteCardCount(room), before, 'white cards leaked');
    assert.deepStrictEqual(room.submissions.get(thief.id)!.whiteCards.map((c) => c.id), victimCards);
    assert.deepStrictEqual(room.submissions.get(victim.id)!.whiteCards.map((c) => c.id), thiefCards);
  });

  await test('PowerUps', 'targeted power-up with an invalid target is rejected and NOT consumed', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    submitAll(room);
    const thief = nonJudges(room)[0];
    const steal = createPowerUpCard(PowerUpType.STEAL_YOUR_ANSWER);
    thief.powerUps.push(steal);
    for (const target of [undefined, thief.id, room.currentJudgeId!, 'nobody']) {
      const ev = room.activatePowerUp(thief.id, steal.id, target);
      assert.strictEqual(ev.length, 0, `target ${target} should be rejected`);
    }
    assert.ok(thief.powerUps.some((p) => p.id === steal.id), 'power-up was consumed');
  });

  await test('PowerUps', 'X-Ray Specs privately reveals up to 2 other submissions', () => {
    const { room } = makeRoom([GameMod.POWERUPS], 5);
    submitAll(room);
    const user = nonJudges(room)[0];
    const xray = createPowerUpCard(PowerUpType.XRAY_SPECS);
    user.powerUps.push(xray);
    const ev = room.activatePowerUp(user.id, xray.id);
    const reveal = ev.find((e) => e.event === 'XRAY_REVEAL');
    assert.ok(reveal, 'no XRAY_REVEAL event');
    assert.strictEqual(reveal!.target, user.id, 'X-Ray result must be private');
    const subs = (reveal!.payload as any).submissions;
    assert.strictEqual(subs.length, 2);
    const own = room.submissions.get(user.id)!.whiteCards[0].text;
    assert.ok(subs.every((s: any) => s.whiteCards[0].text !== own), 'revealed own submission');
  });

  await test('PowerUps', 'NOPE! is dealt now that its reaction window exists (D8)', () => {
    let seen = false;
    for (let i = 0; i < 2000 && !seen; i++) seen = drawRandomPowerUp().type === PowerUpType.NOPE;
    assert.ok(seen, 'NOPE! never came up in 2000 draws');
  });

  await test('PowerUps', 'Tinfoil Hat lets its holder act through an EMP; others stay jammed', () => {
    const { room } = makeRoom([GameMod.POWERUPS]);
    const [a, b] = nonJudges(room);
    room.empRoundsRemaining = 2;
    a.tinfoilHatRoundsLeft = 2;
    const cardA = createPowerUpCard(PowerUpType.CARD_MULLIGAN);
    const cardB = createPowerUpCard(PowerUpType.CARD_MULLIGAN);
    a.powerUps.push(cardA);
    b.powerUps.push(cardB);
    assert.ok(room.activatePowerUp(a.id, cardA.id).length > 0, 'tinfoil holder was jammed');
    assert.strictEqual(room.activatePowerUp(b.id, cardB.id).length, 0, 'EMP did not jam');
  });

  await test('Engine', 'drawing a character card with every type excluded returns null instead of crashing', () => {
    const card = drawRandomCharacterCard('PLAYER', [
      'THE_TRAITOR',
      'THE_HECKLER',
      'THE_GAMBLER',
      'THE_DIPLOMAT',
    ] as any);
    assert.strictEqual(card, null);
  });

  await test('Engine', 'room password is never sent to clients', () => {
    const room = new GameRoom({ password: 'hunter2' });
    const { events } = room.addPlayer('s1', 'A', 'av');
    assert.ok(!JSON.stringify(events).includes('hunter2'));
    assert.ok(!JSON.stringify(room.getRoomInfo()).includes('hunter2'));
  });

  await test('Engine', 'AFK override is refused while a connected judge is still within the grace period', () => {
    const { room } = makeRoom();
    submitAll(room);
    room.advanceToDeliberation();
    const now = Date.now();
    assert.strictEqual(room.canForceJudgeAfk(now), false);
    assert.strictEqual(room.canForceJudgeAfk(now + 60_000), true);
    room.players.get(room.currentJudgeId!)!.status = PlayerStatus.DISCONNECTED;
    assert.strictEqual(room.canForceJudgeAfk(now), true);
  });

  // ── 4. Socket layer ──────────────────────────────────────────────────────
  console.log('\n🌐 Category 4: Socket layer');

  const httpServer = http.createServer();
  const io = new SocketIOServer(httpServer);
  registerSocketHandlers(io as any);
  await new Promise<void>((r) => httpServer.listen(PORT, '127.0.0.1', () => r()));

  await test('Socket', 'malformed payloads on every event are rejected without crashing the server', async () => {
    // 48 bad events in one burst: lift the flood limit (limits.test.ts covers it).
    __setLimitsForTests({ socketBurst: 1000 });
    const s = await connect();
    const events = [
      'CREATE_ROOM', 'JOIN_ROOM', 'SUBMIT_CARD', 'ACTIVATE_POWERUP', 'DISCARD_POWERUP',
      'JUDGE_PICK_WINNER', 'JUDGE_MARK_WORST', 'JUDGE_PICK_FINALISTS', 'CAST_VETO_VOTE',
      'TRIGGER_AFK_ACTION', 'CHAT_MESSAGE', 'PLACE_WAGER',
    ];
    for (const ev of events) {
      for (const bad of [null, 'x', 42, { whiteCardIds: 'abc' }]) {
        s.emit(ev as any, bad);
      }
    }
    const err = once<any>(s, 'ERROR');
    s.emit('JOIN_ROOM', null);
    assert.strictEqual((await err).code, 'INVALID_PAYLOAD');
    await wait(100);
    assert.ok(s.connected, 'server dropped the connection / crashed');
    s.disconnect();
    __setLimitsForTests();
  });

  await test('Socket', 'out-of-range room settings are rejected', async () => {
    const s = await connect();
    const err = once<any>(s, 'ERROR');
    s.emit('CREATE_ROOM', { hostPlayerName: 'H', avatarId: 'a', settings: { maxRounds: 'lots' } });
    assert.strictEqual((await err).code, 'INVALID_PAYLOAD');
    s.disconnect();
  });

  await test('Socket', 'a socket cannot sit in two rooms at once (no ghost players)', async () => {
    const s = await connect();
    const first = await createRoom(s);
    const err = once<any>(s, 'ERROR');
    s.emit('CREATE_ROOM', { hostPlayerName: 'Again', avatarId: 'a', settings: {} });
    assert.strictEqual((await err).code, 'ALREADY_IN_ROOM');
    assert.strictEqual(roomManager.getRoom(first.roomCode)!.players.size, 1);
    s.disconnect();
  });

  await test('Socket', 'reconnecting player stays CONNECTED when the stale socket finally drops', async () => {
    const host = await connect();
    const created = await createRoom(host);
    const p2 = await connect();
    const joined = await joinRoom(p2, created.roomCode, 'P2');

    const replaced = once<any>(p2, 'ERROR');
    const p2b = await connect();
    await joinRoom(p2b, created.roomCode, 'P2', joined.sessionToken);
    assert.strictEqual((await replaced).code, 'SESSION_REPLACED');

    p2.disconnect();
    await wait(200);
    const room = roomManager.getRoom(created.roomCode)!;
    assert.strictEqual(room.players.get(joined.playerId)!.status, PlayerStatus.CONNECTED);
    assert.strictEqual(room.players.size, 2);
    host.disconnect();
    p2b.disconnect();
  });

  await test('Socket', 'chat messages are built server-side (no spoofing, length-capped)', async () => {
    const host = await connect();
    const created = await createRoom(host);
    const p2 = await connect();
    const joined = await joinRoom(p2, created.roomCode, 'RealName');
    const got = once<any>(host, 'CHAT_MESSAGE');
    p2.emit('CHAT_MESSAGE', { message: 'x'.repeat(5000), playerName: 'Impostor', playerId: 'p_fake' } as any);
    const msg = await got;
    assert.strictEqual(msg.playerName, 'RealName');
    assert.strictEqual(msg.playerId, joined.playerId);
    assert.ok(msg.message.length <= 300);
    host.disconnect();
    p2.disconnect();
  });

  await test('Socket', 'AFK judge: timer auto-picks a winner so the game never stalls', async () => {
    __setTimerScaleForTests(0.01); // 90 s judge timer -> 0.9 s
    try {
      const sockets = [await connect(), await connect(), await connect()];
      const ids: string[] = [];
      const hands = new Map<ClientSock, any[]>();
      for (const s of sockets) s.on('HAND_UPDATE', (h: any) => hands.set(s, h.whiteCards));

      const created = await createRoom(sockets[0], { maxRounds: 3 });
      ids.push(created.playerId);
      ids.push((await joinRoom(sockets[1], created.roomCode, 'B')).playerId);
      ids.push((await joinRoom(sockets[2], created.roomCode, 'C')).playerId);

      const roundStart = once<any>(sockets[0], 'ROUND_START');
      sockets[0].emit('START_GAME');
      const { judgePlayerId } = await roundStart;
      await wait(100);

      const revealed = once<any>(sockets[0], 'CARDS_REVEALED');
      sockets.forEach((s, i) => {
        if (ids[i] !== judgePlayerId) {
          s.emit('SUBMIT_CARD', { whiteCardIds: [hands.get(s)![0].id], isDoubleDown: false });
        }
      });
      await revealed;
      // The judge never picks. The judge timer must resolve the round on its own.
      const end = await once<any>(sockets[0], 'ROUND_END', 4000);
      assert.ok(ids.includes(end.winnerPlayerId));
      sockets.forEach((s) => s.disconnect());
    } finally {
      __setTimerScaleForTests(1);
    }
  });

  await new Promise<void>((r) => {
    io.close();
    httpServer.close(() => r());
  });

  const failed = results.filter((r) => !r.passed).length;
  console.log('\n============================================================');
  console.log(
    `📊 HARDENING SUMMARY: ${results.length - failed} PASSED, ${failed} FAILED (TOTAL: ${results.length})`,
  );
  console.log('============================================================\n');
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});

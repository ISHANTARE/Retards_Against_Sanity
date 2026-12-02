// =============================================================================
// protocol_v2.test.ts — Protocol v2 (docs/WEBSOCKET_PROTOCOL.md §7)
//
// Per-player STATE_SYNC snapshots, the ROUND_RESULTS pause, lobby actions
// (leave / kick / update settings / play again), the public room list, and
// room/player cleanup.
// =============================================================================

import assert from 'node:assert';
import http from 'node:http';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import { io as ClientSocket, type Socket as ClientSock } from 'socket.io-client';
import { GameMod, GamePhase, PlayerStatus, RoomVisibility } from '@ras/shared';
import { GameRoom, roomManager } from '../src/engine';
import {
  registerSocketHandlers,
  __setTimerScaleForTests,
  __sweepNowForTests,
} from '../src/socketHandler';
import { roomsRouter } from '../src/routes/rooms';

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

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function makeRoom(mods: GameMod[] = [], extra: Record<string, unknown> = {}, players = 4) {
  const room = new GameRoom({ activeMods: mods, ...extra });
  room.loadCards(
    Array.from({ length: 40 }, (_, i) => ({ id: `b${i}`, text: 'Why _______?', pickCount: 1 })),
    Array.from({ length: 400 }, (_, i) => ({ id: `w${i}`, text: `White ${i}` })),
  );
  const ps = Array.from({ length: players }, (_, i) => room.addPlayer(`s${i}`, `P${i}`, 'av').player);
  return { room, ps };
}

const nonJudges = (room: GameRoom) =>
  [...room.players.values()].filter((p) => p.id !== room.currentJudgeId);

function submitAllAndReveal(room: GameRoom) {
  for (const p of nonJudges(room)) room.submitCards(p.id, [p.hand[0].id]);
  return room.advanceToDeliberation();
}

// ─── Socket helpers ──────────────────────────────────────────────────────────

const PORT = 3096;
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

/** Resolves with the first STATE_SYNC matching the predicate. */
function syncWhere(s: ClientSock, pred: (snap: any) => boolean, timeoutMs = 4000): Promise<any> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      s.off('STATE_SYNC', handler);
      reject(new Error('timed out waiting for matching STATE_SYNC'));
    }, timeoutMs);
    const handler = (snap: any) => {
      if (pred(snap)) {
        clearTimeout(t);
        s.off('STATE_SYNC', handler);
        resolve(snap);
      }
    };
    s.on('STATE_SYNC', handler);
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

async function joinRoom(s: ClientSock, roomCode: string, name: string) {
  const joined = once<any>(s, 'ROOM_JOINED');
  s.emit('JOIN_ROOM', { roomCode, playerName: name, avatarId: 'av', isHostScreen: false });
  return joined;
}

// =============================================================================

async function run() {
  console.log('\n============================================================');
  console.log('🔄 RUNNING PROTOCOL v2 SUITE');
  console.log('============================================================\n');

  // ── 1. Results pause ─────────────────────────────────────────────────────
  console.log('🏆 Category 1: ROUND_RESULTS pause');

  await test('Results', 'a verdict enters ROUND_RESULTS instead of starting the next round', () => {
    const { room } = makeRoom();
    room.startGame();
    const reveal = submitAllAndReveal(room);
    const ev = room.judgePickWinner((reveal[0].payload as any).submissions[0].submissionId);
    assert.strictEqual(room.phase, GamePhase.ROUND_RESULTS);
    assert.ok(ev.some((e) => e.event === 'ROUND_END'));
    assert.ok(!ev.some((e) => e.event === 'ROUND_START'), 'next round started without a pause');
    assert.strictEqual(room.currentRound, 1);

    room.advanceFromResults();
    assert.strictEqual(room.phase, GamePhase.SUBMISSION);
    assert.strictEqual(room.currentRound, 2);
  });

  await test('Results', 'the last round shows results, then GAME_OVER', () => {
    const { room } = makeRoom([], { maxRounds: 1 });
    room.startGame();
    const reveal = submitAllAndReveal(room);
    room.judgePickWinner((reveal[0].payload as any).submissions[0].submissionId);
    assert.strictEqual(room.phase, GamePhase.ROUND_RESULTS);
    room.advanceFromResults();
    assert.strictEqual(room.phase, GamePhase.GAME_OVER);
  });

  await test('Results', 'advanceFromResults does nothing outside ROUND_RESULTS', () => {
    const { room } = makeRoom();
    room.startGame();
    assert.strictEqual(room.advanceFromResults().length, 0);
    assert.strictEqual(room.currentRound, 1);
  });

  // ── 2. Snapshots ─────────────────────────────────────────────────────────
  console.log('\n📸 Category 2: STATE_SYNC snapshots');

  await test('Snapshot', 'contains your own hand and nobody else’s', () => {
    const { room, ps } = makeRoom();
    room.startGame();
    const [me, other] = ps;
    const snap = room.buildSnapshot(me.id);
    assert.strictEqual(snap.you.playerId, me.id);
    assert.deepStrictEqual(
      snap.you.hand.whiteCards.map((c) => c.id),
      me.hand.map((c) => c.id),
    );
    const json = JSON.stringify(snap);
    for (const c of other.hand) {
      assert.ok(!json.includes(`"${c.id}"`), 'another player’s card leaked into the snapshot');
    }
  });

  await test('Snapshot', 'shows who submitted, never what, until the reveal', () => {
    const { room } = makeRoom();
    room.startGame();
    const [a] = nonJudges(room);
    const card = a.hand[0];
    room.submitCards(a.id, [card.id]);
    const judgeSnap = room.buildSnapshot(room.currentJudgeId!);
    assert.deepStrictEqual(judgeSnap.submittedPlayerIds, [a.id]);
    assert.strictEqual(judgeSnap.revealedSubmissions, null);
    assert.ok(!JSON.stringify(judgeSnap).includes(card.text), 'submitted card visible before reveal');
    assert.strictEqual(room.buildSnapshot(a.id).you.hasSubmitted, true);
  });

  await test('Snapshot', 'after the reveal: anonymous entries, in the same order as CARDS_REVEALED', () => {
    const { room } = makeRoom();
    room.startGame();
    const reveal = submitAllAndReveal(room);
    const order = (reveal[0].payload as any).submissions.map((s: any) => s.submissionId);
    const snap = room.buildSnapshot(room.currentJudgeId!);
    assert.deepStrictEqual(snap.revealedSubmissions!.map((s) => s.submissionId), order);
    assert.ok(snap.revealedSubmissions!.every((s: any) => !('playerId' in s)));
  });

  await test('Snapshot', 'never includes the room password; reports hasPassword', () => {
    const { room, ps } = makeRoom([], { password: 'hunter2' });
    const snap = room.buildSnapshot(ps[0].id);
    assert.ok(!JSON.stringify(snap).includes('hunter2'));
    assert.strictEqual(snap.settings.hasPassword, true);
  });

  await test('Snapshot', 'Villain Mode persona is visible only in the judge’s own snapshot', () => {
    const { room } = makeRoom([GameMod.VILLAIN_MODE]);
    room.startGame();
    const judgeSnap = room.buildSnapshot(room.currentJudgeId!);
    const otherSnap = room.buildSnapshot(nonJudges(room)[0].id);
    assert.strictEqual(otherSnap.judgeCharacterCard, null);
    assert.ok(judgeSnap.you.hand.assignedCharacterCard, 'judge cannot see their persona');
    const personaName = judgeSnap.you.hand.assignedCharacterCard!.name;
    assert.ok(!JSON.stringify(otherSnap).includes(personaName), 'persona leaked to a player');
  });

  await test('Snapshot', 'carries the phase deadline, the results and the final scores', () => {
    const { room, ps } = makeRoom([], { maxRounds: 1 });
    room.startGame();
    room.phaseEndsAt = 123456;
    assert.strictEqual(room.buildSnapshot(ps[0].id).phaseEndsAt, 123456);
    const reveal = submitAllAndReveal(room);
    room.judgePickWinner((reveal[0].payload as any).submissions[0].submissionId);
    assert.ok(room.buildSnapshot(ps[0].id).lastRoundResult?.winnerPlayerId);
    room.advanceFromResults();
    assert.ok(room.buildSnapshot(ps[0].id).finalScores?.winnerId);
  });

  // ── 3. Lobby actions (engine) ────────────────────────────────────────────
  console.log('\n🚪 Category 3: Leave, kick, settings, play again, cleanup');

  await test('Leave', 'leaving the lobby removes you; the host role moves to a connected player', () => {
    const { room, ps } = makeRoom();
    const [host, p1, p2] = ps;
    p1.status = PlayerStatus.DISCONNECTED;
    room.leavePlayer(host.id, 'left');
    assert.ok(!room.players.has(host.id));
    // Owner rule: a random *connected* player takes over (never the disconnected one).
    assert.strictEqual(p1.isHost, false, 'host went to a disconnected player');
    assert.strictEqual([...room.players.values()].filter((p) => p.isHost).length, 1);
    assert.ok(p2.isHost || ps[3].isHost);
  });

  await test('Leave', 'leaving mid-game keeps your score on the board but closes your seat', () => {
    const { room } = makeRoom();
    room.startGame();
    const leaver = nonJudges(room)[0];
    leaver.score = 3;
    const token = leaver.sessionToken;
    room.leavePlayer(leaver.id, 'left');
    assert.ok(room.players.has(leaver.id));
    assert.strictEqual(leaver.status, PlayerStatus.DISCONNECTED);
    assert.strictEqual(room.reconnectPlayer('new-sock', token), null, 'left player could rejoin');
  });

  await test('Leave', 'if the judge leaves during submission a new judge is chosen', () => {
    const { room } = makeRoom();
    room.startGame();
    const oldJudge = room.currentJudgeId!;
    room.leavePlayer(oldJudge, 'left');
    assert.notStrictEqual(room.currentJudgeId, oldJudge);
  });

  await test('Settings', 'host can change settings in the lobby only; values are clamped', () => {
    const { room } = makeRoom();
    const res = room.updateSettings({ maxRounds: 15, turnTimerSeconds: 99999, activeMods: [GameMod.POWERUPS] });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(room.settings.maxRounds, 15);
    assert.ok(room.settings.turnTimerSeconds <= 300);
    assert.ok(room.hasMod(GameMod.POWERUPS));
    room.startGame();
    assert.strictEqual(room.updateSettings({ maxRounds: 3 }).ok, false);
  });

  await test('Settings', 'cannot lower max players below the number already in the room', () => {
    const { room } = makeRoom();
    assert.strictEqual(room.updateSettings({ maxPlayers: 3 }).ok, false);
    assert.strictEqual(room.updateSettings({ maxPlayers: 4 }).ok, true);
  });

  await test('Settings', 'reports when the deck selection changed (so cards get reloaded)', () => {
    const { room } = makeRoom([], { selectedDeckIds: ['deck_us'] });
    assert.strictEqual(room.updateSettings({ maxRounds: 5 }).decksChanged, false);
    assert.strictEqual(room.updateSettings({ selectedDeckIds: ['deck_us', 'deck_uk'] }).decksChanged, true);
  });

  await test('PlayAgain', 'resets to the lobby with fresh scores, cards and the original mods', () => {
    const { room, ps } = makeRoom([GameMod.APOCALYPSE_MODE], { maxRounds: 5 });
    const totalWhite = room.cardPool.totalWhite;
    room.startGame();
    ps[3].status = PlayerStatus.DISCONNECTED;
    for (let i = 0; i < 10 && room.phase !== GamePhase.GAME_OVER; i++) {
      const reveal = submitAllAndReveal(room);
      room.judgePickWinner((reveal[0].payload as any).submissions[0].submissionId);
      room.advanceFromResults();
    }
    assert.strictEqual(room.phase, GamePhase.GAME_OVER);
    assert.ok(room.hasMod(GameMod.SPEEDRUN), 'Apocalypse should have added Speedrun by round 5');

    room.resetForNewGame();
    assert.strictEqual(room.phase, GamePhase.LOBBY);
    assert.strictEqual(room.currentRound, 0);
    assert.ok(!room.players.has(ps[3].id), 'disconnected player kept');
    assert.ok([...room.players.values()].every((p) => p.score === 0 && p.hand.length === 0));
    assert.deepStrictEqual(room.settings.activeMods, [GameMod.APOCALYPSE_MODE]);
    assert.strictEqual(room.cardPool.totalWhite, totalWhite);
    assert.ok([...room.players.values()].some((p) => p.isHost));
  });

  await test('Cleanup', 'disconnected players are removed after the grace period (60 s lobby / 15 min game)', () => {
    const lobby = makeRoom();
    const gone = lobby.ps[1];
    lobby.room.disconnectPlayer(gone.id);
    const t0 = Date.now();
    lobby.room.purgeDisconnected(t0 + 30_000);
    assert.ok(lobby.room.players.has(gone.id), 'removed too early');
    lobby.room.purgeDisconnected(t0 + 61_000);
    assert.ok(!lobby.room.players.has(gone.id), 'not removed after 60 s');

    const game = makeRoom();
    game.room.startGame();
    const p = nonJudges(game.room)[0];
    game.room.disconnectPlayer(p.id);
    game.room.purgeDisconnected(t0 + 14 * 60_000);
    assert.ok(game.room.players.has(p.id), 'removed mid-game before 15 min');
    game.room.purgeDisconnected(t0 + 16 * 60_000);
    assert.ok(!game.room.players.has(p.id), 'not removed after 15 min');
  });

  // ── 4. Socket + REST ─────────────────────────────────────────────────────
  console.log('\n🌐 Category 4: Socket + REST');

  const app = express();
  app.use('/api/rooms', roomsRouter);
  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer);
  registerSocketHandlers(io as any);
  await new Promise<void>((r) => httpServer.listen(PORT, '127.0.0.1', () => r()));

  await test('Socket', 'every player gets their own STATE_SYNC after joining', async () => {
    const host = await connect();
    const hostSync = syncWhere(host, (s) => s.players.length === 2);
    const created = await createRoom(host);
    const p2 = await connect();
    const p2Sync = syncWhere(p2, (s) => s.players.length === 2);
    const joined = await joinRoom(p2, created.roomCode, 'B');
    const [hs, ps2] = await Promise.all([hostSync, p2Sync]);
    assert.strictEqual(hs.you.playerId, created.playerId);
    assert.strictEqual(ps2.you.playerId, joined.playerId);
    assert.strictEqual(hs.version, 2);
    assert.strictEqual(hs.you.isHost, true);
    host.disconnect();
    p2.disconnect();
  });

  await test('Socket', 'results pause: ROUND_RESULTS with a deadline, then the next round starts', async () => {
    __setTimerScaleForTests(0.02); // 6 s results pause -> 0.12 s
    try {
      const socks = [await connect(), await connect(), await connect()];
      const created = await createRoom(socks[0], { maxRounds: 3 });
      await joinRoom(socks[1], created.roomCode, 'B');
      await joinRoom(socks[2], created.roomCode, 'C');

      const inSubmission = syncWhere(socks[0], (s) => s.phase === 'SUBMISSION');
      socks[0].emit('START_GAME');
      const snap0 = await inSubmission;
      assert.ok(snap0.phaseEndsAt > snap0.serverTime, 'no submission deadline');

      // Each non-judge submits from their own snapshot.
      const revealed = syncWhere(socks[0], (s) => s.phase === 'DELIBERATION');
      for (const s of socks) s.emit('REQUEST_SYNC');
      const mine = await Promise.all(socks.map((s) => syncWhere(s, () => true)));
      mine.forEach((snap, i) => {
        if (!snap.you.isJudge) {
          socks[i].emit('SUBMIT_CARD', { whiteCardIds: [snap.you.hand.whiteCards[0].id], isDoubleDown: false });
        }
      });
      const delib = await revealed;
      const judgeIdx = mine.findIndex((s) => s.you.isJudge);

      const results = syncWhere(socks[0], (s) => s.phase === 'ROUND_RESULTS');
      socks[judgeIdx].emit('JUDGE_PICK_WINNER', { submissionId: delib.revealedSubmissions[0].submissionId });
      const res = await results;
      assert.ok(res.lastRoundResult?.winnerPlayerId);
      assert.ok(res.phaseEndsAt > res.serverTime, 'results pause has no deadline');

      const next = await syncWhere(socks[0], (s) => s.phase === 'SUBMISSION' && s.round === 2);
      assert.strictEqual(next.lastRoundResult, null);
      socks.forEach((s) => s.disconnect());
    } finally {
      __setTimerScaleForTests(1);
    }
  });

  await test('Socket', 'only the host can kick; a kicked player is told and removed', async () => {
    const host = await connect();
    const created = await createRoom(host);
    const p2 = await connect();
    const joined = await joinRoom(p2, created.roomCode, 'B');
    const p3 = await connect();
    const joined3 = await joinRoom(p3, created.roomCode, 'C');

    const notHost = once<any>(p2, 'ERROR');
    p2.emit('KICK_PLAYER', { playerId: joined3.playerId });
    assert.strictEqual((await notHost).code, 'NOT_HOST');

    const kicked = once<any>(p2, 'ERROR');
    host.emit('KICK_PLAYER', { playerId: joined.playerId });
    assert.strictEqual((await kicked).code, 'KICKED');
    await wait(100);
    const room = roomManager.getRoom(created.roomCode)!;
    assert.ok(!room.players.has(joined.playerId));

    // The kicked socket is free to start or join another room.
    const again = once<any>(p2, 'ROOM_CREATED');
    p2.emit('CREATE_ROOM', { hostPlayerName: 'B2', avatarId: 'a', settings: { selectedDeckIds: ['deck_us'] } });
    assert.ok((await again).roomCode);
    [host, p2, p3].forEach((s) => s.disconnect());
  });

  await test('Socket', 'host can update settings in the lobby (deck change reloads cards); others cannot', async () => {
    const host = await connect();
    const created = await createRoom(host);
    const p2 = await connect();
    await joinRoom(p2, created.roomCode, 'B');
    const room = roomManager.getRoom(created.roomCode)!;
    const usWhite = room.cardPool.totalWhite;

    const denied = once<any>(p2, 'ERROR');
    p2.emit('UPDATE_SETTINGS', { settings: { maxRounds: 3 } });
    assert.strictEqual((await denied).code, 'NOT_HOST');

    const bad = once<any>(host, 'ERROR');
    host.emit('UPDATE_SETTINGS', { settings: { maxRounds: 'lots' } });
    assert.strictEqual((await bad).code, 'INVALID_PAYLOAD');

    const updated = syncWhere(p2, (s) => s.settings.maxRounds === 7);
    host.emit('UPDATE_SETTINGS', { settings: { maxRounds: 7, selectedDeckIds: ['deck_us', 'deck_blue'] } });
    await updated;
    assert.ok(room.cardPool.totalWhite > usWhite, 'cards were not reloaded for the new decks');
    host.disconnect();
    p2.disconnect();
  });

  await test('Socket', 'LEAVE_ROOM frees the socket to create a new room', async () => {
    const s = await connect();
    const first = await createRoom(s);
    s.emit('LEAVE_ROOM');
    await wait(100);
    assert.strictEqual(roomManager.getRoom(first.roomCode), undefined, 'empty room not closed');
    const again = once<any>(s, 'ROOM_CREATED');
    s.emit('CREATE_ROOM', { hostPlayerName: 'H', avatarId: 'a', settings: {} });
    assert.ok((await again).roomCode);
    s.disconnect();
  });

  await test('Socket', 'a host refreshing the page keeps the room; empty rooms close after the grace period', async () => {
    const s = await connect();
    const created = await createRoom(s);
    s.disconnect();
    await wait(100);
    assert.ok(roomManager.getRoom(created.roomCode), 'room closed the instant its host disconnected');
    __sweepNowForTests(Date.now() + 30_000);
    assert.ok(roomManager.getRoom(created.roomCode), 'room closed before the grace period');
    __sweepNowForTests(Date.now() + 3 * 60_000);
    assert.strictEqual(roomManager.getRoom(created.roomCode), undefined, 'abandoned room never closed');
  });

  await test('Socket', 'host grace period: back in time keeps host; gone 30 s hands it to a connected player', async () => {
    __setTimerScaleForTests(0.01); // 30 s grace -> 0.3 s
    try {
      const host = await connect();
      const created = await createRoom(host);
      const b = await connect();
      const joinedB = await joinRoom(b, created.roomCode, 'B');
      const c = await connect();
      const joinedC = await joinRoom(c, created.roomCode, 'C');

      // Drops and comes straight back: still host after the window.
      host.disconnect();
      await wait(50);
      const host2 = await connect();
      const back = once<any>(host2, 'ROOM_JOINED');
      host2.emit('JOIN_ROOM', {
        roomCode: created.roomCode,
        playerName: '',
        avatarId: 'av',
        isHostScreen: false,
        reconnectToken: created.sessionToken,
      });
      assert.strictEqual((await back).isHost, true);
      await wait(500);
      const room = roomManager.getRoom(created.roomCode)!;
      assert.strictEqual(room.players.get(created.playerId)!.isHost, true, 'lost host despite returning');

      // Drops and stays away: a connected player takes over.
      const handover = syncWhere(b, (s) => s.hostPlayerId !== created.playerId);
      host2.disconnect();
      const snap = await handover;
      assert.ok([joinedB.playerId, joinedC.playerId].includes(snap.hostPlayerId));
      b.disconnect();
      c.disconnect();
    } finally {
      __setTimerScaleForTests(1);
    }
  });

  await test('REST', 'GET /api/rooms lists public rooms only, with no secrets', async () => {
    const pub = await connect();
    const pubRoom = await createRoom(pub, { visibility: RoomVisibility.PUBLIC, password: 'pw123' });
    const priv = await connect();
    const privRoom = await createRoom(priv, { visibility: RoomVisibility.PRIVATE });
    const res = await fetch(`${URL}/api/rooms`);
    const body: any = await res.json();
    const codes = body.rooms.map((r: any) => r.roomCode);
    assert.ok(codes.includes(pubRoom.roomCode));
    assert.ok(!codes.includes(privRoom.roomCode), 'private room listed');
    const entry = body.rooms.find((r: any) => r.roomCode === pubRoom.roomCode);
    assert.strictEqual(entry.hasPassword, true);
    assert.strictEqual(entry.isJoinable, true);
    assert.strictEqual(entry.hostName, 'Host');
    assert.ok(!JSON.stringify(body).includes('pw123'), 'password leaked');
    pub.disconnect();
    priv.disconnect();
  });

  await new Promise<void>((r) => {
    io.close();
    httpServer.close(() => r());
  });

  const failed = results.filter((r) => !r).length;
  console.log('\n============================================================');
  console.log(`📊 PROTOCOL v2 SUMMARY: ${results.length - failed} PASSED, ${failed} FAILED (TOTAL: ${results.length})`);
  console.log('============================================================\n');
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});

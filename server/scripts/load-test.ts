// =============================================================================
// load-test.ts — Bot load test (M9).
//
// Fills many rooms with bots who play whole games as fast as the timers allow:
// random answers, power-ups and NOPE!s, accusations, debates and verdicts,
// with a different mix of mods in each room. Every snapshot a bot receives is
// checked against invariants (no duplicate cards, caps respected, anonymous
// answers, one judge...). Exits non-zero on any violation, server error, or a
// room that never finished its game.
//
//   npm -w server run load-test                                 (in-process, fast timers)
//   npm -w server run load-test -- --rooms 30 --bots 12 --rounds 6
//   npm -w server run load-test -- --url http://localhost:3001  (a server you started)
//
// In-process mode uses the database in server/.env (DATABASE_URL), which needs
// the official decks (`npm -w server run db:setup`). Don't point --url at
// production: the bots create real rooms.
// =============================================================================

import 'dotenv/config';
import http from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { io as connectSocket, type Socket } from 'socket.io-client';
import type { GameStateSnapshot } from '@ras/shared';
import { GAME_DEFAULTS, GameMod } from '@ras/shared';
import { registerSocketHandlers, __setLimitsForTests, __setTimerScaleForTests } from '../src/socketHandler';

// ─── Options ─────────────────────────────────────────────────────────────────

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const ROOMS = Number(arg('rooms', '20'));
const BOTS = Math.min(Number(arg('bots', '12')), GAME_DEFAULTS.MAX_PLAYERS);
const ROUNDS = Number(arg('rounds', '6')); // power-ups need 5+ rounds
const SCALE = Number(arg('scale', '0.08')); // in-process timer speed-up (0.08 → a 45 s timer takes 3.6 s)
const URL_ARG = arg('url', '');
const ROOM_TIMEOUT_MS = Number(arg('timeout', '240000'));

/** Each room gets one of these mixes, so every mod is exercised under load. */
const MOD_MIXES: GameMod[][] = [
  [],
  [GameMod.POWERUPS, GameMod.THE_TRAITOR],
  [GameMod.POWERUPS, GameMod.UNHINGED_DEBATE, GameMod.DEFENSE_ATTORNEY],
  [GameMod.POWERUPS, GameMod.LAST_MAN_STANDING, GameMod.SIDE_DECK],
  [GameMod.POWERUPS, GameMod.THE_FINAL_BOSS, GameMod.PEOPLES_COURT],
  [GameMod.EVENT_CARDS, GameMod.WILD_CARDS, GameMod.THE_DOUBLE_DOWN, GameMod.THE_AUCTION],
  [GameMod.POWERUPS, GameMod.CHARACTER_CARDS, GameMod.VILLAIN_MODE, GameMod.PLOT_TWIST],
];

/** Errors a bot can cause by playing badly or too late; not server faults. */
const RETRYABLE = new Set(['WAIT_FOR_REACTION']);
const FATAL = new Set(['INTERNAL_ERROR', 'INVALID_PAYLOAD', 'RATE_LIMITED', 'TOO_MANY_CONNECTIONS']);

// ─── Bookkeeping ─────────────────────────────────────────────────────────────

const stats = {
  actions: 0,
  snapshots: 0,
  errors: new Map<string, number>(),
  violations: [] as string[],
  latencies: [] as number[],
  slowest: [] as Array<[number, string]>,
  powerUps: new Map<string, number>(),
  rounds: 0,
};
const countError = (code: string) => stats.errors.set(code, (stats.errors.get(code) ?? 0) + 1);
const violation = (msg: string) => {
  if (stats.violations.length < 200) stats.violations.push(msg);
};
const pick = <T>(xs: T[]): T | undefined => xs[Math.floor(Math.random() * xs.length)];
const shuffle = <T>(xs: T[]): T[] => [...xs].sort(() => Math.random() - 0.5);

interface RoomRun {
  index: number;
  code: string;
  mods: GameMod[];
  bots: Bot[];
  finished: boolean;
  startedAt: number;
}

// ─── A bot ───────────────────────────────────────────────────────────────────

class Bot {
  snap: GameStateSnapshot | null = null;
  private lastServerTime = 0;
  private lastActAt = 0;
  private sentAt: number | null = null;
  private sentKey = '';
  private timer: NodeJS.Timeout | null = null;
  /** Things done once per round/phase, so a stale snapshot doesn't repeat them. */
  private done = new Set<string>();
  private lastKey: string | null = null;

  constructor(
    readonly socket: Socket,
    readonly room: RoomRun,
    readonly name: string,
  ) {
    socket.on('STATE_SYNC', (s) => this.onSnapshot(s));
    // Counted once per room (by its first bot): what actually fired.
    socket.on('POWERUP_TRIGGERED', (p: { powerUpType: string }) => {
      if (room.bots[0] === this) stats.powerUps.set(p.powerUpType, (stats.powerUps.get(p.powerUpType) ?? 0) + 1);
    });
    socket.on('ERROR', (e) => {
      countError(e.code);
      this.sentAt = null; // a rejected action gets no snapshot
      if (FATAL.has(e.code)) violation(`room ${room.index} ${name}: server said ${e.code}: ${e.message}`);
      if (RETRYABLE.has(e.code) && this.lastKey) this.done.delete(this.lastKey);
    });
  }

  private onSnapshot(s: GameStateSnapshot) {
    stats.snapshots++;
    if (this.sentAt !== null) {
      const ms = Date.now() - this.sentAt;
      stats.latencies.push(ms);
      stats.slowest.push([ms, this.sentKey]);
      if (stats.slowest.length > 50) stats.slowest = stats.slowest.sort((a, b) => b[0] - a[0]).slice(0, 5);
      this.sentAt = null;
    }
    this.check(s);
    if (this.room.bots[0] === this && s.round > (this.snap?.round ?? 0)) stats.rounds++;
    this.snap = s;
    if (s.phase === 'GAME_OVER') this.room.finished = this.room.finished || s.you.isHost;
    this.schedule();
  }

  /** Invariants every snapshot must hold. */
  private check(s: GameStateSnapshot) {
    const where = `room ${this.room.index} ${this.name} r${s.round} ${s.phase}`;
    if (s.version !== 2) violation(`${where}: snapshot version ${s.version}`);
    if (s.serverTime < this.lastServerTime) violation(`${where}: server time went backwards`);
    if (s.round > s.totalRounds) violation(`${where}: round ${s.round} of ${s.totalRounds}`);
    this.lastServerTime = s.serverTime;

    const ids = s.players.map((p) => p.id);
    if (new Set(ids).size !== ids.length) violation(`${where}: duplicate players`);
    if (!ids.includes(s.you.playerId)) violation(`${where}: I'm not in the player list`);
    for (const p of s.players) {
      if (p.score < 0 || !Number.isInteger(p.score)) violation(`${where}: ${p.name} has score ${p.score}`);
      if ('hand' in p || 'whiteCards' in p) violation(`${where}: another player's hand is public`);
    }
    const inRound = !['LOBBY', 'GAME_OVER'].includes(s.phase);
    if (inRound && (!s.judgePlayerId || !ids.includes(s.judgePlayerId))) violation(`${where}: no judge`);
    if (s.you.isJudge && s.you.hasSubmitted) violation(`${where}: the judge submitted an answer`);

    const hand = s.you.hand;
    const cardIds = hand.whiteCards.map((c) => c.id);
    if (new Set(cardIds).size !== cardIds.length) violation(`${where}: duplicate cards in hand`);
    const cap = s.settings.handSize + GAME_DEFAULTS.HAND_CAP_EXTRA;
    if (hand.whiteCards.length > cap) violation(`${where}: ${hand.whiteCards.length} cards in hand (cap ${cap})`);
    if (hand.powerUps.length > GAME_DEFAULTS.MAX_POWERUPS) {
      violation(`${where}: ${hand.powerUps.length} power-ups (max ${GAME_DEFAULTS.MAX_POWERUPS})`);
    }
    if (s.revealedSubmissions && JSON.stringify(s.revealedSubmissions).includes('playerId')) {
      violation(`${where}: revealed answers name their players`);
    }
  }

  private schedule() {
    if (this.timer || this.room.finished) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.decide();
    }, 20 + Math.random() * 100);
  }

  /** Stays well under the per-socket rate limit, like a (very fast) human. */
  private act(key: string, event: string, payload?: unknown) {
    if (this.done.has(key)) return false;
    this.done.add(key);
    this.lastKey = key;
    this.lastActAt = Date.now();
    this.sentAt = Date.now();
    this.sentKey = key;
    stats.actions++;
    if (payload === undefined) (this.socket as any).emit(event);
    else (this.socket as any).emit(event, payload);
    return true;
  }

  private decide() {
    const s = this.snap;
    if (!s || this.room.finished) return;
    if (Date.now() - this.lastActAt < 150) {
      this.schedule();
      return;
    }
    const you = s.you;
    const hand = you.hand;
    const r = s.round;
    const others = s.players.filter((p) => p.id !== you.playerId && !p.isEliminated);

    // Keep-or-burn choices first: the server waits on them.
    if (hand.pendingPowerUp) {
      const burn = pick([hand.pendingPowerUp, ...hand.powerUps])!;
      this.act(`burn:${hand.pendingPowerUp.id}`, 'DISCARD_POWERUP', { discardedPowerUpId: burn.id });
      return;
    }
    if (hand.pendingWhiteChoice) {
      const c = hand.pendingWhiteChoice;
      const keep = shuffle(c.offeredCards).slice(0, c.keepCount).map((x) => x.id);
      this.act(`keep:${c.offeredCards.map((x) => x.id).join()}`, 'RESOLVE_WHITE_CHOICE', { keepCardIds: keep });
      return;
    }

    if (s.reaction?.canNope && Math.random() < 0.45) {
      this.act(`nope:${s.reaction.id}:${s.reaction.cancelled}`, 'PLAY_NOPE', { reactionId: s.reaction.id });
      return;
    }

    // A random power-up now and then (the server rejects bad timing; that's fine).
    const phaseKey = `${r}:${s.phase}`;
    const usable = hand.powerUps.filter((p) => p.type !== 'NOPE');
    if (usable.length > 0 && !this.done.has(`pu-try:${phaseKey}`)) {
      this.done.add(`pu-try:${phaseKey}`);
      if (Math.random() < 0.3) {
        const pu = pick(usable)!;
        this.act(`pu:${pu.id}`, 'ACTIVATE_POWERUP', { powerUpId: pu.id, targetPlayerId: pick(others)?.id });
        return;
      }
    }

    switch (s.phase) {
      case 'SUBMISSION': {
        if (you.isJudge || you.hasSubmitted || you.isSpectating || !s.blackCard) break;
        if (hand.sideDeckDrawAvailable && Math.random() < 0.25 && this.act(`side:${r}`, 'SIDE_DECK_DRAW')) break;
        this.submit(s);
        break;
      }
      case 'INTERCEPTION':
        if (s.settings.activeMods.includes(GameMod.THE_AUCTION) && !you.isJudge && you.hasSubmitted) {
          this.act(`wager:${r}`, 'PLACE_WAGER', { wager: Math.random() < 0.5 ? 0 : 1 });
        }
        break;
      case 'DELIBERATION': {
        const subs = s.revealedSubmissions ?? [];
        if (you.isJudge) {
          if (s.reaction || subs.length === 0) break;
          const defense = s.settings.activeMods.includes(GameMod.DEFENSE_ATTORNEY);
          if (defense && !s.defenseFinalistIds && subs.length >= 2) {
            const two = shuffle(subs).slice(0, 2).map((x) => x.submissionId);
            this.act(`finalists:${r}`, 'JUDGE_PICK_FINALISTS', { finalistSubmissionIds: two });
          } else {
            const pool = s.defenseFinalistIds ? subs.filter((x) => s.defenseFinalistIds!.includes(x.submissionId)) : subs;
            this.act(`pick:${r}`, 'JUDGE_PICK_WINNER', { submissionId: pick(pool)!.submissionId });
          }
        } else if (s.settings.activeMods.includes(GameMod.THE_TRAITOR) && !you.accusedPlayerId && Math.random() < 0.6) {
          const suspect = pick(others.filter((p) => p.id !== s.judgePlayerId));
          if (suspect) this.act(`accuse:${r}`, 'ACCUSE', { playerId: suspect.id });
        }
        break;
      }
      case 'DEBATE':
        if (you.isJudge) {
          const alt = Math.random() < 0.5 ? null : (pick(s.revealedSubmissions ?? [])?.submissionId ?? null);
          this.act(`debate:${r}`, 'DEBATE_VERDICT', { submissionId: alt });
        }
        break;
      case 'VERDICT_AND_VETO':
        if (s.vetoWindow && !you.isJudge) {
          this.act(`veto:${r}`, 'CAST_VETO_VOTE', { voteToOverrule: Math.random() < 0.5 });
        }
        break;
      case 'PROMPT_CHOICE':
        if (s.promptChoice?.chooserId === you.playerId) {
          this.act(`prompt:${r}`, 'CHOOSE_PROMPT', { blackCardId: pick(s.promptChoice.options)!.id });
        }
        break;
    }
  }

  private submit(s: GameStateSnapshot) {
    const need = s.blackCard!.pickCount;
    const cards = shuffle(s.you.hand.whiteCards);
    const plain = cards.filter((c) => !c.wildType);
    const chosen = (plain.length >= need ? plain : cards).slice(0, need);
    if (chosen.length < need) return;
    const copyable = s.players.filter(
      (p) => p.id !== s.you.playerId && p.id !== s.judgePlayerId && !p.isEliminated,
    );
    const overrides = chosen
      .filter((c) => c.wildType)
      .map((c) =>
        c.wildType === 'BLANK'
          ? { cardId: c.id, customText: 'A bot wrote this' }
          : { cardId: c.id, targetPlayerId: pick(copyable)?.id },
      );
    // Double down now and then, when it's allowed and there are spare cards.
    const me = s.players.find((p) => p.id === s.you.playerId);
    const spare = plain.filter((c) => !chosen.includes(c)).slice(0, need);
    const canDouble =
      (me?.score ?? 0) >= 1 && s.you.hand.doubleDownCharges > 0 && spare.length === need && Math.random() < 0.3;
    this.act(`submit:${s.round}`, 'SUBMIT_CARD', {
      whiteCardIds: chosen.map((c) => c.id),
      isDoubleDown: canDouble,
      doubleDownWhiteCardIds: canDouble ? spare.map((c) => c.id) : [],
      wildOverrides: overrides,
    });
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.socket.disconnect();
  }
}

// ─── Running a room ──────────────────────────────────────────────────────────

function connect(url: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = connectSocket(url, { transports: ['websocket'], reconnection: false, forceNew: true });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

function once<T>(s: Socket, event: string, ms = 15000): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), ms);
    (s as any).once(event, (p: T) => {
      clearTimeout(t);
      resolve(p);
    });
  });
}

async function runRoom(url: string, index: number): Promise<RoomRun> {
  const mods = MOD_MIXES[index % MOD_MIXES.length];
  const room: RoomRun = { index, code: '', mods, bots: [], finished: false, startedAt: Date.now() };
  const hostSock = await connect(url);
  room.bots.push(new Bot(hostSock, room, 'Bot 1'));
  const created = once<{ roomCode: string }>(hostSock, 'ROOM_CREATED');
  hostSock.emit('CREATE_ROOM', {
    hostPlayerName: 'Bot 1',
    avatarId: 'avatar_01',
    settings: { maxRounds: ROUNDS, selectedDeckIds: ['deck_us'], activeMods: mods },
  });
  room.code = (await created).roomCode;

  for (let i = 2; i <= BOTS; i++) {
    const s = await connect(url);
    room.bots.push(new Bot(s, room, `Bot ${i}`));
    // A join is confirmed by the first snapshot (protocol v2).
    const joined = once(s, 'STATE_SYNC');
    s.emit('JOIN_ROOM', { roomCode: room.code, playerName: `Bot ${i}`, avatarId: 'avatar_01', isHostScreen: false });
    await joined;
  }
  hostSock.emit('START_GAME');

  const deadline = Date.now() + ROOM_TIMEOUT_MS;
  while (!room.finished && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
  if (!room.finished) {
    const s = room.bots[0].snap;
    violation(`room ${index} (${mods.join('+') || 'vanilla'}) never finished: stuck in ${s?.phase} round ${s?.round}`);
  }
  for (const b of room.bots) b.stop();
  return room;
}

// ─── Main ────────────────────────────────────────────────────────────────────

const pct = (xs: number[], p: number) => {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
};

async function main() {
  let url = URL_ARG;
  let close: (() => Promise<void>) | null = null;
  let peakHeap = 0;
  let heapTimer: NodeJS.Timeout | null = null;

  if (!url) {
    // In-process server: real socket handlers, faster timers, per-IP limits
    // lifted (every bot is on 127.0.0.1). Per-socket rate limits stay on.
    __setTimerScaleForTests(SCALE);
    __setLimitsForTests({ roomsPerIp: 1_000_000, connectionsPerIp: 1_000_000 });
    const httpServer = http.createServer();
    const io = new SocketIOServer(httpServer, { maxHttpBufferSize: 16 * 1024 });
    registerSocketHandlers(io as any);
    await new Promise<void>((r) => httpServer.listen(0, '127.0.0.1', () => r()));
    const port = (httpServer.address() as { port: number }).port;
    url = `http://127.0.0.1:${port}`;
    close = () =>
      new Promise((r) => {
        io.close();
        httpServer.close(() => r());
      });
    heapTimer = setInterval(() => (peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed)), 250);
  }

  console.log(`🤖 Load test: ${ROOMS} rooms × ${BOTS} bots, ${ROUNDS} rounds each → ${url}${close ? ` (in-process, timers ×${SCALE})` : ''}`);
  const started = Date.now();
  const rooms = await Promise.all(
    Array.from({ length: ROOMS }, (_, i) =>
      new Promise<RoomRun>((resolve) => setTimeout(resolve, i * 40)).then(() =>
        runRoom(url, i).catch((err) => {
          violation(`room ${i} failed to set up: ${err.message}`);
          return { index: i, code: '', mods: [], bots: [], finished: false, startedAt: 0 } as RoomRun;
        }),
      ),
    ),
  );
  const seconds = (Date.now() - started) / 1000;
  if (heapTimer) clearInterval(heapTimer);
  if (close) await close();

  const finished = rooms.filter((r) => r.finished).length;
  console.log('\n──────────────── Results ────────────────');
  console.log(`Games finished:   ${finished} / ${rooms.length} in ${seconds.toFixed(1)} s`);
  console.log(`Rounds played:    ${stats.rounds}`);
  const fired = [...stats.powerUps.entries()].sort((a, b) => b[1] - a[1]);
  console.log(`Power-ups fired:  ${fired.length ? fired.map(([t, n]) => `${t} ×${n}`).join(', ') : 'none'}`);
  console.log(`Bot actions:      ${stats.actions}  (${(stats.actions / seconds).toFixed(0)}/s)`);
  console.log(`Snapshots:        ${stats.snapshots}  (${(stats.snapshots / seconds).toFixed(0)}/s)`);
  console.log(
    `Action → update:  p50 ${pct(stats.latencies, 50)} ms, p95 ${pct(stats.latencies, 95)} ms, max ${pct(stats.latencies, 100)} ms`,
  );
  const slow = stats.slowest.sort((a, b) => b[0] - a[0]).slice(0, 3);
  if (slow.length) console.log(`Slowest:          ${slow.map(([ms, k]) => `${k} ${ms} ms`).join(', ')}`);
  if (peakHeap) console.log(`Peak heap:        ${(peakHeap / 1024 / 1024).toFixed(0)} MB`);
  const errors = [...stats.errors.entries()].sort((a, b) => b[1] - a[1]);
  console.log(`Rejected actions: ${errors.length ? errors.map(([c, n]) => `${c} ×${n}`).join(', ') : 'none'}`);
  if (stats.violations.length) {
    console.log(`\n❌ ${stats.violations.length} problem(s):`);
    for (const v of stats.violations.slice(0, 30)) console.log(`   • ${v}`);
    process.exit(1);
  }
  console.log('\n✅ No invariant violations, no server errors, every game finished.');
  process.exit(0);
}

main().catch((err) => {
  console.error('Load test crashed:', err);
  process.exit(1);
});

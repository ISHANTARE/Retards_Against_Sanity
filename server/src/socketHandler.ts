// =============================================================================
// socketHandler.ts — Socket.io Event Handler Registration
//
// Bridges the pure GameRoom engine with Socket.io by:
//   1. Validating every client payload with a Zod schema (see @ras/shared).
//   2. Calling the appropriate GameRoom method.
//   3. Dispatching the returned GameEvents as Socket.io emits.
//   4. Starting whichever phase timer the room's new phase needs.
//
// Timer management lives here because the engine itself is timer-free for
// testability. All timers flow through `syncTimers`, so any action that
// changes the phase (a submission, a power-up, a disconnect, a timer firing)
// gets the right follow-up timer.
//
// See: docs/WEBSOCKET_PROTOCOL.md
// =============================================================================

import type { Server, Socket } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '@ras/shared';
import {
  GamePhase,
  GameMod,
  EventCardType,
  GAME_DEFAULTS,
  CreateRoomSchema,
  JoinRoomSchema,
  SubmitCardSchema,
  ActivatePowerUpSchema,
  DiscardPowerUpSchema,
  JudgePickWinnerSchema,
  PlayNopeSchema,
  AccuseSchema,
  ChoosePromptSchema,
  DebateVerdictSchema,
  JudgePickFinalistsSchema,
  CastVetoVoteSchema,
  TriggerAfkActionSchema,
  SendChatSchema,
  PlaceWagerSchema,
  ResolveWhiteChoiceSchema,
  KickPlayerSchema,
  UpdateSettingsSchema,
  NoPayloadSchema,
  PlayerStatus,
} from '@ras/shared';
import { roomManager } from './engine';
import type { GameEvent, GameRoom } from './engine';
import { deckService } from './services/deckService';
import { DEFAULT_LIMITS, SlidingWindow, TokenBucket, clientIp, type Limits } from './limits';

type TypedServer = Server<ClientToServerEvents, ServerToClientEvents>;
type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

/** Minimal shape of a Zod schema, so this file needs no direct zod import. */
type Parser<T> = {
  safeParse(input: unknown): { success: true; data: T } | { success: false };
};

// ─── Event Dispatcher ────────────────────────────────────────────────────────

/**
 * Takes an array of GameEvents from the engine and dispatches them
 * as actual Socket.io emits.
 */
function dispatchEvents(io: TypedServer, events: GameEvent[], roomCode: string): void {
  const room = roomManager.getRoom(roomCode);
  if (!room) return;

  for (const evt of events) {
    const { target, event, payload } = evt;

    if (target === 'all') {
      io.to(roomCode).emit(event as any, payload as any);
    } else if (target.startsWith('all-except:')) {
      const excludePlayerId = target.slice('all-except:'.length);
      const excludePlayer = room.players.get(excludePlayerId);
      if (excludePlayer) {
        io.to(roomCode)
          .except(excludePlayer.socketId)
          .emit(event as any, payload as any);
      } else {
        io.to(roomCode).emit(event as any, payload as any);
      }
    } else {
      const targetPlayer = room.players.get(target);
      if (targetPlayer) {
        io.to(targetPlayer.socketId).emit(event as any, payload as any);
      }
    }
  }
}

// ─── Room Timers ─────────────────────────────────────────────────────────────

const roomTimers: Map<string, NodeJS.Timeout> = new Map();

/** Multiplier applied to every timer. Tests shrink it so a 90 s timer takes 0.9 s. */
let timerScale = 1;

/** Test-only: speed up (or restore) all room timers. */
export function __setTimerScaleForTests(scale: number): void {
  timerScale = scale;
}

function clearRoomTimer(roomCode: string): void {
  const timer = roomTimers.get(roomCode);
  if (timer) {
    clearTimeout(timer);
    roomTimers.delete(roomCode);
  }
  const room = roomManager.getRoom(roomCode);
  if (room) room.phaseEndsAt = null;
}

function setRoomTimer(room: GameRoom, seconds: number, callback: () => void): void {
  clearRoomTimer(room.roomCode);
  const delayMs = seconds * 1000 * timerScale;
  // Clients count down to this (STATE_SYNC.phaseEndsAt).
  room.phaseEndsAt = Date.now() + delayMs;
  const fire = () => {
    roomTimers.delete(room.roomCode);
    // The room may have been deleted (or its code reused) since the timer was set.
    if (roomManager.getRoom(room.roomCode) !== room) return;
    // A power-up is waiting out its NOPE! window: let it resolve first, so a
    // round can't end in the middle of a Steal (D4) or a NOPE! chain (D8).
    if (room.pendingReaction) {
      const wait = Math.max(50, (room.pendingReaction.endsAt - Date.now()) * timerScale + 250);
      roomTimers.set(room.roomCode, setTimeout(fire, wait));
      return;
    }
    room.phaseEndsAt = null;
    try {
      callback();
    } catch (err) {
      console.error(`[timer] room ${room.roomCode}:`, err);
    }
  };
  roomTimers.set(room.roomCode, setTimeout(fire, delayMs));
}

// ─── Reaction windows (NOPE!) ────────────────────────────────────────────────
// One timer per room for the open NOPE! window. It's re-armed whenever the
// window changes (a NOPE! restarts it) and resolves the card when it closes.

const reactionTimers: Map<string, { id: string; endsAt: number; timer: NodeJS.Timeout }> = new Map();

function cancelReactionTimer(roomCode: string): void {
  const t = reactionTimers.get(roomCode);
  if (t) clearTimeout(t.timer);
  reactionTimers.delete(roomCode);
}

function syncReactionTimer(io: TypedServer, room: GameRoom): void {
  const r = room.pendingReaction;
  const current = reactionTimers.get(room.roomCode);
  if (!r) {
    cancelReactionTimer(room.roomCode);
    return;
  }
  if (current && current.id === r.id && current.endsAt === r.endsAt) return;
  cancelReactionTimer(room.roomCode);
  const delay = Math.max(0, (r.endsAt - Date.now()) * timerScale);
  const timer = setTimeout(() => {
    reactionTimers.delete(room.roomCode);
    if (roomManager.getRoom(room.roomCode) !== room) return;
    act(io, room, () => room.resolvePendingReaction());
  }, delay);
  reactionTimers.set(room.roomCode, { id: r.id, endsAt: r.endsAt, timer });
}

/**
 * Runs an engine action, emits its events, then starts whatever timer the
 * room's new phase needs. Every state change goes through here.
 */
function act(io: TypedServer, room: GameRoom, action: () => GameEvent[]): void {
  const before = { phase: room.phase, round: room.currentRound };
  const events = action();
  dispatchEvents(io, events, room.roomCode);
  syncTimers(io, room, before);
  syncReactionTimer(io, room);
  syncRoom(io, room);
}

/**
 * Protocol v2: sends every connected player their own STATE_SYNC snapshot.
 * Delta events are only animation cues; this is the source of truth.
 */
function syncRoom(io: TypedServer, room: GameRoom): void {
  if (roomManager.getRoom(room.roomCode) !== room) return;
  const now = Date.now();
  for (const p of room.players.values()) {
    if (p.status === PlayerStatus.DISCONNECTED) continue;
    io.to(p.socketId).emit('STATE_SYNC', room.buildSnapshot(p.id, now));
  }
  const screens = roomScreens.get(room.roomCode);
  if (screens && screens.size > 0) {
    const table = room.buildTableSnapshot(now);
    for (const sid of screens) io.to(sid).emit('TABLE_SYNC', table);
  }
}

// ─── TV / host screens (M8) ──────────────────────────────────────────────────
// A screen watches a room without being a player: no hand, never the judge,
// not counted anywhere. It gets the public table (TABLE_SYNC) and the room's
// broadcast cues for sounds and animations.

const roomScreens: Map<string, Set<string>> = new Map(); // roomCode → socket ids
const screenRoomOf: Map<string, string> = new Map(); // socket id → roomCode

function addScreen(roomCode: string, socketId: string): void {
  removeScreen(socketId);
  if (!roomScreens.has(roomCode)) roomScreens.set(roomCode, new Set());
  roomScreens.get(roomCode)!.add(socketId);
  screenRoomOf.set(socketId, roomCode);
}

function removeScreen(socketId: string): string | undefined {
  const roomCode = screenRoomOf.get(socketId);
  if (!roomCode) return undefined;
  screenRoomOf.delete(socketId);
  roomScreens.get(roomCode)?.delete(socketId);
  if (roomScreens.get(roomCode)?.size === 0) roomScreens.delete(roomCode);
  return roomCode;
}

function dropRoomScreens(roomCode: string): void {
  for (const sid of roomScreens.get(roomCode) ?? []) screenRoomOf.delete(sid);
  roomScreens.delete(roomCode);
}

/** Periodic housekeeping: expire seats, close abandoned/finished rooms. */
// ─── Abuse limits (M9) ───────────────────────────────────────────────────────

let limits: Limits = { ...DEFAULT_LIMITS };
let roomCreations = new SlidingWindow(limits.roomsPerIp, limits.roomWindowMs);
const connectionsByIp: Map<string, number> = new Map();

/** Test-only: set the abuse limits (and forget everything counted so far). */
export function __setLimitsForTests(overrides: Partial<Limits> = {}): void {
  limits = { ...DEFAULT_LIMITS, ...overrides };
  roomCreations = new SlidingWindow(limits.roomsPerIp, limits.roomWindowMs);
}

function sweepRooms(io: TypedServer, now: number): void {
  roomCreations.sweep(now);
  for (const { room, events, closed } of roomManager.sweep(now)) {
    if (closed) {
      clearRoomTimer(room.roomCode);
      cancelHostTimer(room.roomCode);
      cancelReactionTimer(room.roomCode);
      dropRoomScreens(room.roomCode);
      io.in(room.roomCode).socketsLeave(room.roomCode);
      continue;
    }
    // Removing players can change the phase (e.g. too few players left).
    const before = { phase: room.phase, round: room.currentRound };
    dispatchEvents(io, events, room.roomCode);
    syncTimers(io, room, before);
    syncRoom(io, room);
  }
}

let activeIo: TypedServer | null = null;

// ─── Host grace period ───────────────────────────────────────────────────────
// Owner rule: a disconnected host keeps the role for 30 s. One timer per room,
// restarted if the host drops again, cancelled when they come back.

const hostTimers: Map<string, NodeJS.Timeout> = new Map();

function cancelHostTimer(roomCode: string): void {
  const t = hostTimers.get(roomCode);
  if (t) clearTimeout(t);
  hostTimers.delete(roomCode);
}

function startHostTimer(io: TypedServer, room: GameRoom): void {
  cancelHostTimer(room.roomCode);
  const delayMs = GAME_DEFAULTS.HOST_RECONNECT_GRACE_SECONDS * 1000 * timerScale;
  const t = setTimeout(() => {
    hostTimers.delete(room.roomCode);
    if (roomManager.getRoom(room.roomCode) !== room) return;
    // This timer *is* the grace period (it's cancelled if the host returns),
    // so tell the engine the full window has passed.
    act(io, room, () => room.transferHostIfAbsent(Number.POSITIVE_INFINITY));
  }, delayMs);
  t.unref();
  hostTimers.set(room.roomCode, t);
}

/** Test-only: run the room sweep as if the clock read `now`. */
export function __sweepNowForTests(now: number): void {
  if (activeIo) sweepRooms(activeIo, now);
}

/** Starts the timer for the room's current phase if the phase (or round) changed. */
function syncTimers(
  io: TypedServer,
  room: GameRoom,
  before: { phase: GamePhase; round: number },
): void {
  if (room.phase === before.phase && room.currentRound === before.round) return;

  switch (room.phase) {
    case GamePhase.SUBMISSION:
      startSubmissionTimer(io, room);
      break;
    case GamePhase.INTERCEPTION:
      if (room.hasMod(GameMod.POWERUPS) || room.hasMod(GameMod.THE_AUCTION)) {
        startInterceptionTimer(io, room);
      } else {
        // Nothing can happen in the interception window: go straight to judging.
        act(io, room, () => room.advanceToDeliberation());
      }
      break;
    case GamePhase.DELIBERATION:
      startJudgeTimer(io, room, GAME_DEFAULTS.DEFAULT_JUDGE_TIMER);
      break;
    case GamePhase.VERDICT_AND_VETO:
      startVetoTimer(io, room);
      break;
    case GamePhase.PROMPT_CHOICE:
      // The Final Boss: the challenger gets a while to choose, then option 1 is used.
      setRoomTimer(room, GAME_DEFAULTS.PROMPT_CHOICE_SECONDS, () => {
        if (room.phase !== GamePhase.PROMPT_CHOICE) return;
        act(io, room, () => room.autoChoosePrompt());
      });
      break;
    case GamePhase.DEBATE:
      // Unhinged Debate: if the judge doesn't decide, their original pick stands.
      setRoomTimer(room, GAME_DEFAULTS.DEBATE_SECONDS, () => {
        if (room.phase !== GamePhase.DEBATE) return;
        act(io, room, () => room.debateVerdict(null));
      });
      break;
    case GamePhase.ROUND_RESULTS:
      setRoomTimer(room, GAME_DEFAULTS.RESULTS_PAUSE_SECONDS, () => {
        if (room.phase !== GamePhase.ROUND_RESULTS) return;
        act(io, room, () => room.advanceFromResults());
      });
      break;
    default:
      clearRoomTimer(room.roomCode);
  }
}

function startSubmissionTimer(io: TypedServer, room: GameRoom): void {
  let timerSeconds = room.hasMod(GameMod.SPEEDRUN)
    ? GAME_DEFAULTS.SPEEDRUN_TIMER
    : room.settings.turnTimerSeconds;

  if (room.activeEventCard?.type === EventCardType.RUSH_HOUR) {
    timerSeconds = Math.max(5, Math.floor(timerSeconds / 2));
  }

  setRoomTimer(room, timerSeconds, () => {
    if (room.phase !== GamePhase.SUBMISSION) return;

    act(io, room, () => {
      const events: GameEvent[] = [];
      // Auto-submit for anyone who ran out of time.
      for (const p of room.getParticipatingPlayers()) {
        if (room.phase !== GamePhase.SUBMISSION) break;
        if (p.id === room.currentJudgeId || room.submissions.has(p.id)) continue;

        const pickCount = room.currentBlackCard?.pickCount ?? 1;
        // Prefer standard white cards for auto-submit
        const normalCards = p.hand.filter((c) => !c.wildType);
        const sourcePool = normalCards.length >= pickCount ? normalCards : p.hand;
        const autoCards = sourcePool.slice(0, Math.min(pickCount, sourcePool.length));
        if (autoCards.length === 0) continue;

        const wildOverrides = autoCards
          .filter((c) => c.wildType === 'BLANK')
          .map((c) => ({ cardId: c.id, customText: '[Auto-submitted]' }));
        events.push(
          ...room.submitCards(p.id, autoCards.map((c) => c.id), false, wildOverrides),
        );
      }
      // Anyone who still couldn't submit (e.g. an empty hand) is skipped.
      if (room.phase === GamePhase.SUBMISSION) {
        events.push(...room.advanceToDeliberation());
      }
      return events;
    });
  });
}

function startInterceptionTimer(io: TypedServer, room: GameRoom): void {
  setRoomTimer(room, GAME_DEFAULTS.INTERCEPTION_WINDOW, () => {
    if (room.phase !== GamePhase.INTERCEPTION) return;
    act(io, room, () => room.advanceToDeliberation());
  });
}

/** If the judge doesn't pick in time, a winner is picked at random so the game never stalls. */
function startJudgeTimer(io: TypedServer, room: GameRoom, seconds: number): void {
  setRoomTimer(room, seconds, () => {
    if (room.phase !== GamePhase.DELIBERATION) return;
    act(io, room, () => room.judgeAutoPick());
  });
}

function startVetoTimer(io: TypedServer, room: GameRoom): void {
  // People's Court gets its full vote window; otherwise (Power-Ups on) it's the
  // short objection pause for a Reverse Card (D5).
  const seconds = room.hasMod(GameMod.PEOPLES_COURT)
    ? GAME_DEFAULTS.DEFAULT_VETO_TIMER
    : GAME_DEFAULTS.OBJECTION_PAUSE_SECONDS;
  setRoomTimer(room, seconds, () => {
    if (room.phase !== GamePhase.VERDICT_AND_VETO) return;
    act(io, room, () => room.resolveVerdict());
  });
}

// ─── Deck loading ────────────────────────────────────────────────────────────

/**
 * Loads and merges the selected decks. Cards whose text appears in more than
 * one deck (e.g. US + UK editions) are only included once.
 */
async function loadDeckCards(deckIds: string[]) {
  const black: Array<{ id: string; text: string; pickCount: number }> = [];
  const white: Array<{ id: string; text: string }> = [];
  const seenBlack = new Set<string>();
  const seenWhite = new Set<string>();

  for (const deckId of deckIds) {
    const deck = await deckService.getDeckById(deckId);
    if (!deck) continue;
    for (const c of deck.blackCards) {
      if (seenBlack.has(c.text)) continue;
      seenBlack.add(c.text);
      black.push({ id: c.id, text: c.text, pickCount: c.pickCount });
    }
    for (const c of deck.whiteCards) {
      if (seenWhite.has(c.text)) continue;
      seenWhite.add(c.text);
      white.push({ id: c.id, text: c.text });
    }
  }
  return { black, white };
}

// ═══════════════════════════════════════════════════════════════════════════════
// HANDLER REGISTRATION
// ═══════════════════════════════════════════════════════════════════════════════

export function registerSocketHandlers(io: TypedServer): void {
  activeIo = io;
  const sweeper = setInterval(
    () => sweepRooms(io, Date.now()),
    GAME_DEFAULTS.ROOM_SWEEP_INTERVAL_SECONDS * 1000,
  );
  sweeper.unref(); // never keeps the process alive on its own

  io.on('connection', (socket: TypedSocket) => {
    let creatingRoom = false;
    let lastChatAt = 0;

    const sendError = (code: string, message: string) => socket.emit('ERROR', { code, message });

    // ── Abuse limits (M9) ──────────────────────────────────────────────
    const ip = clientIp(socket.handshake);
    const open = (connectionsByIp.get(ip) ?? 0) + 1;
    connectionsByIp.set(ip, open);
    socket.on('disconnect', () => {
      const left = (connectionsByIp.get(ip) ?? 1) - 1;
      if (left <= 0) connectionsByIp.delete(ip);
      else connectionsByIp.set(ip, left);
    });
    if (open > limits.connectionsPerIp) {
      sendError('TOO_MANY_CONNECTIONS', 'Too many connections from your network. Close some game tabs and try again.');
      socket.disconnect(true);
      return;
    }

    // Every incoming event spends a token. Floods are dropped (with a notice
    // at most every 2 s); a socket that keeps flooding is cut off.
    const bucket = new TokenBucket(limits.socketBurst, limits.socketPerSecond);
    let dropped = 0;
    let floodStartedAt = 0;
    let lastNoticeAt = 0;
    socket.use((_packet, next) => {
      const now = Date.now();
      if (bucket.take(now)) {
        next();
        return;
      }
      if (now - floodStartedAt > limits.floodWindowMs) {
        floodStartedAt = now;
        dropped = 0;
      }
      dropped++;
      if (dropped >= limits.floodDisconnectAfter) {
        sendError('RATE_LIMITED', 'You were disconnected for sending too many actions.');
        socket.disconnect(true);
        return;
      }
      if (now - lastNoticeAt > 2000) {
        lastNoticeAt = now;
        sendError('RATE_LIMITED', 'Slow down! Some of your actions were ignored.');
      }
    });

    /**
     * Registers a handler whose payload is validated first. Bad payloads get an
     * INVALID_PAYLOAD error; exceptions are caught and logged instead of
     * crashing the process (which would end every game on the server).
     */
    function on<T>(event: string, schema: Parser<T>, handler: (data: T) => void | Promise<void>) {
      (socket as any).on(event, async (raw: unknown) => {
        const parsed = schema.safeParse(raw);
        if (!parsed.success) {
          sendError('INVALID_PAYLOAD', `Invalid ${event} payload.`);
          return;
        }
        try {
          await handler(parsed.data);
        } catch (err) {
          console.error(`[${event}] handler error:`, err);
          sendError('INTERNAL_ERROR', 'Something went wrong on the server.');
        }
      });
    }

    /** The room and player this socket belongs to, if any. */
    function context() {
      const ctx = roomManager.getBySocketId(socket.id);
      if (!ctx) return undefined;
      const player = ctx.room.players.get(ctx.playerId);
      if (!player) return undefined;
      return { room: ctx.room, player };
    }

    /** Closes a room right away once nobody is left in it at all. */
    function closeRoomIfEmpty(room: GameRoom) {
      if (room.players.size === 0) {
        clearRoomTimer(room.roomCode);
        cancelHostTimer(room.roomCode);
        roomManager.deleteRoom(room.roomCode);
      }
    }

    /** Like context(), but also requires the socket to be the current judge. */
    function judgeContext() {
      const ctx = context();
      if (!ctx) return undefined;
      if (ctx.player.id !== ctx.room.currentJudgeId) {
        sendError('NOT_JUDGE', 'Only the judge can do that.');
        return undefined;
      }
      return ctx;
    }

    // ── CREATE_ROOM ────────────────────────────────────────────────────
    on('CREATE_ROOM', CreateRoomSchema, async (payload) => {
      if (context() || creatingRoom || screenRoomOf.has(socket.id)) {
        sendError('ALREADY_IN_ROOM', 'You are already in a room.');
        return;
      }
      if (!roomCreations.hit(ip)) {
        sendError('RATE_LIMITED', 'Too many new rooms from your network. Try again in a few minutes.');
        return;
      }
      creatingRoom = true;
      try {
        const room = roomManager.createRoom(payload.settings);
        const deckIds =
          room.settings.selectedDeckIds.length > 0 ? room.settings.selectedDeckIds : ['deck_us'];

        const { black, white } = await loadDeckCards(deckIds);
        if (black.length === 0 || white.length === 0) {
          roomManager.deleteRoom(room.roomCode);
          sendError('INSUFFICIENT_CARDS', 'Selected decks must contain both Black and White cards.');
          return;
        }
        room.loadCards(black, white);

        const { player, events } = room.addPlayer(socket.id, payload.hostPlayerName, payload.avatarId);
        socket.join(room.roomCode);
        roomManager.registerSocket(socket.id, room.roomCode, player.id);

        socket.emit('ROOM_CREATED', {
          roomCode: room.roomCode,
          playerId: player.id,
          sessionToken: player.sessionToken,
          settings: room.publicSettings(),
        });
        dispatchEvents(io, events, room.roomCode);
        syncRoom(io, room);
      } finally {
        creatingRoom = false;
      }
    });

    // ── JOIN_ROOM ──────────────────────────────────────────────────────
    on('JOIN_ROOM', JoinRoomSchema, (payload) => {
      if (context() || creatingRoom) {
        sendError('ALREADY_IN_ROOM', 'You are already in a room.');
        return;
      }

      const room = roomManager.getRoom(payload.roomCode);
      if (!room) {
        sendError('ROOM_NOT_FOUND', 'Room not found.');
        return;
      }

      // TV / host screen (M8): watches the table, never plays.
      if (payload.isHostScreen) {
        if (room.settings.password && payload.password !== room.settings.password) {
          sendError('WRONG_PASSWORD', 'Incorrect room password.');
          return;
        }
        addScreen(room.roomCode, socket.id);
        socket.join(room.roomCode);
        socket.emit('SCREEN_JOINED', { roomCode: room.roomCode });
        socket.emit('TABLE_SYNC', room.buildTableSnapshot());
        return;
      }
      if (screenRoomOf.has(socket.id)) {
        sendError('ALREADY_IN_ROOM', 'This screen is showing a room. Open the game in another tab to play.');
        return;
      }

      // Returning player: take back their seat (supports mid-game reconnects).
      if (payload.reconnectToken) {
        const reconnected = room.reconnectPlayer(socket.id, payload.reconnectToken);
        if (reconnected) {
          const { player, events, previousSocketId } = reconnected;
          if (previousSocketId !== socket.id) {
            // The seat moves to this socket. Detach the old one so its eventual
            // disconnect can't mark the player as gone.
            roomManager.unregisterSocket(previousSocketId);
            io.to(previousSocketId).emit('ERROR', {
              code: 'SESSION_REPLACED',
              message: 'This seat was taken over by a newer connection.',
            });
            io.in(previousSocketId).socketsLeave(room.roomCode);
          }
          socket.join(room.roomCode);
          roomManager.registerSocket(socket.id, room.roomCode, player.id);
          room.emptySince = null;
          if (player.isHost) cancelHostTimer(room.roomCode);
          dispatchEvents(io, events, room.roomCode);
          syncRoom(io, room);
          return;
        }
      }

      if (!payload.playerName) {
        sendError('INVALID_NAME', 'Player name is required.');
        return;
      }
      if (room.phase !== GamePhase.LOBBY) {
        sendError('GAME_IN_PROGRESS', 'Game already in progress.');
        return;
      }
      if (room.players.size >= room.settings.maxPlayers) {
        sendError('ROOM_FULL', 'Room is full.');
        return;
      }
      if (room.settings.password && payload.password !== room.settings.password) {
        sendError('WRONG_PASSWORD', 'Incorrect room password.');
        return;
      }

      const { player, events } = room.addPlayer(socket.id, payload.playerName, payload.avatarId);
      socket.join(room.roomCode);
      roomManager.registerSocket(socket.id, room.roomCode, player.id);
      room.emptySince = null;
      dispatchEvents(io, events, room.roomCode);
      syncRoom(io, room);
    });

    // ── LEAVE_ROOM ─────────────────────────────────────────────────────
    on('LEAVE_ROOM', NoPayloadSchema, () => {
      const screenRoom = removeScreen(socket.id);
      if (screenRoom) {
        socket.leave(screenRoom);
        return;
      }
      const ctx = context();
      if (!ctx) return;
      const { room, player } = ctx;
      roomManager.unregisterSocket(socket.id);
      act(io, room, () => room.leavePlayer(player.id, 'left'));
      socket.leave(room.roomCode);
      closeRoomIfEmpty(room);
    });

    // ── KICK_PLAYER (host) ─────────────────────────────────────────────
    on('KICK_PLAYER', KickPlayerSchema, (payload) => {
      const ctx = context();
      if (!ctx) return;
      const { room, player } = ctx;
      if (!player.isHost) {
        sendError('NOT_HOST', 'Only the host can kick players.');
        return;
      }
      const target = room.players.get(payload.playerId);
      if (!target || target.id === player.id) {
        sendError('INVALID_TARGET', 'That player can’t be kicked.');
        return;
      }
      const targetSocketId = target.socketId;
      roomManager.unregisterSocket(targetSocketId);
      io.to(targetSocketId).emit('ERROR', { code: 'KICKED', message: 'The host removed you from the room.' });
      io.in(targetSocketId).socketsLeave(room.roomCode);
      act(io, room, () => room.leavePlayer(target.id, 'kicked'));
    });

    // ── UPDATE_SETTINGS (host, lobby) ──────────────────────────────────
    on('UPDATE_SETTINGS', UpdateSettingsSchema, async (payload) => {
      const ctx = context();
      if (!ctx) return;
      const { room, player } = ctx;
      if (!player.isHost) {
        sendError('NOT_HOST', 'Only the host can change settings.');
        return;
      }
      const previousDecks = [...room.settings.selectedDeckIds];
      const result = room.updateSettings(payload.settings);
      if (!result.ok) {
        sendError('SETTINGS_REJECTED', result.error ?? 'Those settings can’t be applied.');
        return;
      }
      if (result.decksChanged) {
        const deckIds =
          room.settings.selectedDeckIds.length > 0 ? room.settings.selectedDeckIds : ['deck_us'];
        const { black, white } = await loadDeckCards(deckIds);
        if (black.length === 0 || white.length === 0) {
          room.updateSettings({ selectedDeckIds: previousDecks });
          sendError('INSUFFICIENT_CARDS', 'Selected decks must contain both Black and White cards.');
        } else if (room.phase === GamePhase.LOBBY) {
          room.loadCards(black, white);
        }
      }
      syncRoom(io, room);
    });

    // ── PLAY_AGAIN (host, after GAME_OVER) ─────────────────────────────
    on('PLAY_AGAIN', NoPayloadSchema, () => {
      const ctx = context();
      if (!ctx) return;
      const { room, player } = ctx;
      if (!player.isHost) {
        sendError('NOT_HOST', 'Only the host can start a new game.');
        return;
      }
      if (room.phase !== GamePhase.GAME_OVER) {
        sendError('NOT_GAME_OVER', 'The current game hasn’t finished yet.');
        return;
      }
      act(io, room, () => room.resetForNewGame());
    });

    // ── REQUEST_SYNC ───────────────────────────────────────────────────
    on('REQUEST_SYNC', NoPayloadSchema, () => {
      const ctx = context();
      if (!ctx) return;
      socket.emit('STATE_SYNC', ctx.room.buildSnapshot(ctx.player.id));
    });

    // ── START_GAME ─────────────────────────────────────────────────────
    on('START_GAME', NoPayloadSchema, () => {
      const ctx = context();
      if (!ctx) return;
      const { room, player } = ctx;

      if (!player.isHost) {
        sendError('NOT_HOST', 'Only the host can start.');
        return;
      }
      if (room.phase !== GamePhase.LOBBY) {
        sendError('ALREADY_STARTED', 'Game already started.');
        return;
      }
      if (room.getActivePlayers().length < GAME_DEFAULTS.MIN_PLAYERS) {
        sendError(
          'NOT_ENOUGH_PLAYERS',
          `At least ${GAME_DEFAULTS.MIN_PLAYERS} players are required to start.`,
        );
        return;
      }
      if (
        room.cardPool.totalBlack === 0 ||
        room.cardPool.totalWhite < room.players.size * room.settings.handSize
      ) {
        sendError('INSUFFICIENT_CARDS', 'Not enough cards in the selected decks for this lobby size.');
        return;
      }

      act(io, room, () => room.startGame());
    });

    // ── SUBMIT_CARD ────────────────────────────────────────────────────
    on('SUBMIT_CARD', SubmitCardSchema, (payload) => {
      const ctx = context();
      if (!ctx) return;
      act(io, ctx.room, () =>
        ctx.room.submitCards(
          ctx.player.id,
          payload.whiteCardIds,
          payload.isDoubleDown,
          payload.wildOverrides,
          payload.doubleDownWhiteCardIds,
        ),
      );
    });

    // ── SIDE_DECK_DRAW ─────────────────────────────────────────────────
    on('SIDE_DECK_DRAW', NoPayloadSchema, () => {
      const ctx = context();
      if (!ctx) return;
      act(io, ctx.room, () => {
        const events = ctx.room.sideDeckDraw(ctx.player.id);
        if (events.length === 0) {
          sendError(
            'SIDE_DECK_UNAVAILABLE',
            'You can’t use the side deck right now (once per round, before submitting, with room in your hand).',
          );
        }
        return events;
      });
    });

    // ── RESOLVE_WHITE_CHOICE (hand cap reached on a pull) ──────────────
    on('RESOLVE_WHITE_CHOICE', ResolveWhiteChoiceSchema, (payload) => {
      const ctx = context();
      if (!ctx) return;
      act(io, ctx.room, () => {
        const events = ctx.room.resolveWhiteChoice(ctx.player.id, payload.keepCardIds);
        if (events.length === 0) sendError('INVALID_CHOICE', 'Pick only from the offered cards, up to the limit shown.');
        return events;
      });
    });

    // ── ACTIVATE_POWERUP ───────────────────────────────────────────────
    on('ACTIVATE_POWERUP', ActivatePowerUpSchema, (payload) => {
      const ctx = context();
      if (!ctx) return;
      act(io, ctx.room, () =>
        ctx.room.activatePowerUp(ctx.player.id, payload.powerUpId, payload.targetPlayerId),
      );
    });

    // ── DISCARD_POWERUP ────────────────────────────────────────────────
    on('DISCARD_POWERUP', DiscardPowerUpSchema, (payload) => {
      const ctx = context();
      if (!ctx) return;
      act(io, ctx.room, () => ctx.room.discardPowerUp(ctx.player.id, payload.discardedPowerUpId));
    });

    // ── PLACE_WAGER (The Auction) ──────────────────────────────────────
    on('PLACE_WAGER', PlaceWagerSchema, (payload) => {
      const ctx = context();
      if (!ctx) return;
      act(io, ctx.room, () => ctx.room.placeAuctionWager(ctx.player.id, payload.wager));
    });

    // ── JUDGE_PICK_WINNER ──────────────────────────────────────────────
    on('JUDGE_PICK_WINNER', JudgePickWinnerSchema, (payload) => {
      const ctx = judgeContext();
      if (!ctx) return;
      if (ctx.room.pendingReaction) {
        sendError('WAIT_FOR_REACTION', 'Hold on, a power-up is being played. Try again in a moment.');
        return;
      }
      act(io, ctx.room, () => ctx.room.judgePickWinner(payload.submissionId));
    });

    // ── DEBATE_VERDICT (Unhinged Debate: keep or switch) ───────────────
    on('DEBATE_VERDICT', DebateVerdictSchema, (payload) => {
      const ctx = judgeContext();
      if (!ctx) return;
      act(io, ctx.room, () => ctx.room.debateVerdict(payload.submissionId));
    });

    // ── PLAY_NOPE (answer a power-up within its window) ────────────────
    on('PLAY_NOPE', PlayNopeSchema, (payload) => {
      const ctx = context();
      if (!ctx) return;
      act(io, ctx.room, () => {
        const events = ctx.room.playNope(ctx.player.id, payload.reactionId);
        if (events.length === 0) sendError('NOPE_REJECTED', 'You can’t play a NOPE! on that right now.');
        return events;
      });
    });

    // ── ACCUSE (The Traitor) ───────────────────────────────────────────
    on('ACCUSE', AccuseSchema, (payload) => {
      const ctx = context();
      if (!ctx) return;
      act(io, ctx.room, () => ctx.room.accuse(ctx.player.id, payload.playerId));
    });

    // ── CHOOSE_PROMPT (The Final Boss challenger) ──────────────────────
    on('CHOOSE_PROMPT', ChoosePromptSchema, (payload) => {
      const ctx = context();
      if (!ctx) return;
      act(io, ctx.room, () => ctx.room.choosePrompt(ctx.player.id, payload.blackCardId));
    });

    // ── JUDGE_PICK_FINALISTS (Defense Attorney) ────────────────────────
    on('JUDGE_PICK_FINALISTS', JudgePickFinalistsSchema, (payload) => {
      const ctx = judgeContext();
      if (!ctx) return;
      const { room } = ctx;
      const events = room.judgePickFinalists(payload.finalistSubmissionIds);
      if (events.length === 0) return;
      dispatchEvents(io, events, room.roomCode);
      // Finalists get their defense time, then the judge has the normal grace
      // period to confirm. If they still don't, a finalist is picked at random.
      startJudgeTimer(io, room, room.settings.defenseTimerSeconds + GAME_DEFAULTS.JUDGE_AFK_GRACE);
      // Snapshots carry the finalists and the new countdown.
      syncRoom(io, room);
    });

    // ── CAST_VETO_VOTE ─────────────────────────────────────────────────
    on('CAST_VETO_VOTE', CastVetoVoteSchema, (payload) => {
      const ctx = context();
      if (!ctx) return;
      act(io, ctx.room, () => ctx.room.castVetoVote(ctx.player.id, payload.voteToOverrule));
    });

    // ── TRIGGER_AFK_ACTION ─────────────────────────────────────────────
    on('TRIGGER_AFK_ACTION', TriggerAfkActionSchema, (payload) => {
      const ctx = context();
      if (!ctx) return;
      const { room } = ctx;
      if (payload.action === 'WAIT_FOR_JUDGE') return; // The judge timer keeps running.

      if (!room.canForceJudgeAfk()) {
        sendError('JUDGE_NOT_AFK', 'Give the judge a little longer before overriding them.');
        return;
      }
      act(io, room, () => room.judgeAutoPick());
    });

    // ── CHAT_MESSAGE ───────────────────────────────────────────────────
    on('CHAT_MESSAGE', SendChatSchema, (payload) => {
      const ctx = context();
      if (!ctx) return;
      const now = Date.now();
      if (now - lastChatAt < GAME_DEFAULTS.CHAT_COOLDOWN_MS) return; // Silently drop spam.
      lastChatAt = now;

      // Identity comes from the server, never from the client.
      io.to(ctx.room.roomCode).emit('CHAT_MESSAGE', {
        playerId: ctx.player.id,
        playerName: ctx.player.name,
        message: payload.message,
        timestamp: now,
      });
    });

    // ── DISCONNECT ─────────────────────────────────────────────────────
    socket.on('disconnect', () => {
      removeScreen(socket.id);
      const ctx = roomManager.unregisterSocket(socket.id);
      if (!ctx) return;
      const { room, playerId } = ctx;

      // Stale socket: the player already reconnected on a newer one.
      const leaving = room.players.get(playerId);
      if (leaving?.socketId !== socket.id) return;
      if (leaving.isHost) startHostTimer(io, room);

      try {
        act(io, room, () => room.disconnectPlayer(playerId));
      } catch (err) {
        console.error('[disconnect] handler error:', err);
      }

      // Keep the room for a while so a host who refreshes the page can come
      // back. The sweeper closes it if nobody reconnects (EMPTY_ROOM_GRACE).
      const anyoneConnected = Array.from(room.players.values()).some(
        (p) => p.status !== PlayerStatus.DISCONNECTED,
      );
      if (!anyoneConnected) room.emptySince ??= Date.now();
    });
  });
}

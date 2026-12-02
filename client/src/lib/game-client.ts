'use client';

// =============================================================================
// game-client.ts — The client's single connection to the game server.
//
// The server sends a full STATE_SYNC snapshot after every change (Protocol v2),
// so the client never reconstructs state from events: it stores the latest
// snapshot and renders it. This module owns the socket, keeps the store in
// sync, reclaims your seat after a refresh or reconnect, and exposes one
// function per player action.
// =============================================================================

import { create } from 'zustand';
import { PowerUpType } from '@ras/shared';
import type {
  ErrorPayload,
  GameStateSnapshot,
  RoomSettings,
  TableSnapshot,
  WildCardOverride,
} from '@ras/shared';
import { getSocket } from './socket';
import { clearSession, loadSession, saveName, saveSession } from './session';
import { play } from './sound';
import { emitFx } from './fx';

export type ConnectionState = 'idle' | 'connecting' | 'connected' | 'reconnecting';

/** Why we're no longer in a room, when the server decided it. */
export type ExitReason = 'kicked' | 'replaced' | 'room-closed' | 'server-restarting' | null;

interface GameStore {
  connection: ConnectionState;
  snapshot: GameStateSnapshot | null;
  /** TV / host screen (M8): the public table this tab is showing. */
  table: TableSnapshot | null;
  /** serverTime − local time, so countdowns match the server's clock. */
  clockOffset: number;
  error: (ErrorPayload & { at: number }) | null;
  exitReason: ExitReason;
  /** True while a create/join request is waiting for the server. */
  pending: boolean;
}

export const useGame = create<GameStore>(() => ({
  connection: 'idle',
  snapshot: null,
  table: null,
  clockOffset: 0,
  error: null,
  exitReason: null,
  pending: false,
}));

/** The room this tab is trying to be in (used to reclaim the seat on reconnect). */
let wantedRoom: string | null = null;
/** Name used for the pending join, so it can be remembered once it succeeds. */
let pendingName: string | null = null;
/** The room this tab shows as a TV screen, if any (rejoined on reconnect). */
let wantedScreen: { code: string; password?: string } | null = null;
let bound = false;

function bindSocket() {
  if (bound) return;
  bound = true;
  const socket = getSocket();

  socket.on('connect', () => {
    useGame.setState({ connection: 'connected' });
    reclaimSeat();
    rejoinScreen();
  });
  socket.on('disconnect', () => {
    useGame.setState({ connection: 'reconnecting' });
  });

  // Network drops (M9). engine.io only listens for `offline` on non-localhost
  // hosts, and once the network is back it waits out its backoff (up to 5 s).
  // Let go of a dead connection at once, and come back the moment we can.
  window.addEventListener('offline', () => {
    if (socket.connected) socket.io.engine?.close();
  });
  window.addEventListener('online', () => {
    if (socket.connected || (!wantedRoom && !wantedScreen)) return;
    socket.disconnect().connect(); // restart now, skipping the backoff wait
  });

  socket.on('STATE_SYNC', (snapshot) => {
    useGame.setState({
      snapshot,
      clockOffset: snapshot.serverTime - Date.now(),
      pending: false,
      exitReason: null,
    });
  });

  socket.on('TABLE_SYNC', (table) => {
    if (!wantedScreen || table.roomCode !== wantedScreen.code) return;
    useGame.setState({
      table,
      clockOffset: table.serverTime - Date.now(),
      pending: false,
      exitReason: null,
    });
  });

  // Power-ups announce themselves with a sound (M7). The Cone of Shame's sad
  // trombone plays only on the shamed player's device (D7); everyone else boos.
  socket.on('POWERUP_TRIGGERED', (p) => {
    const me = useGame.getState().snapshot?.you.playerId;
    const atYou = Boolean(me && p.targetPlayerId === me);
    emitFx(p.animationCue, { atYou });
    if (p.powerUpType === PowerUpType.CONE_OF_SHAME) {
      play(atYou ? 'SFX_EMBARRASSED' : 'SFX_CROWD_BOO');
      return;
    }
    play(p.audioCue);
  });

  socket.on('ROOM_CREATED', (p) => {
    wantedRoom = p.roomCode;
    saveSession({ roomCode: p.roomCode, sessionToken: p.sessionToken, playerId: p.playerId });
    if (pendingName) saveName(pendingName);
  });

  socket.on('ROOM_JOINED', (p) => {
    if (!wantedRoom) return;
    saveSession({ roomCode: wantedRoom, sessionToken: p.sessionToken, playerId: p.playerId });
    if (pendingName) saveName(pendingName);
  });

  socket.on('ERROR', (err) => {
    // A TV screen whose room has gone (or never existed).
    if (wantedScreen && !useGame.getState().snapshot) {
      if (err.code === 'ROOM_NOT_FOUND' || err.code === 'SERVER_RESTARTING') {
        const hadTable = useGame.getState().table !== null;
        useGame.setState({
          table: null,
          pending: false,
          exitReason: hadTable ? (err.code === 'SERVER_RESTARTING' ? 'server-restarting' : 'room-closed') : null,
          error: hadTable ? null : { ...err, at: Date.now() },
        });
        return;
      }
    }
    const inRoom = useGame.getState().snapshot !== null;
    const exit: ExitReason =
      err.code === 'KICKED'
        ? 'kicked'
        : err.code === 'SESSION_REPLACED'
          ? 'replaced'
          : err.code === 'SERVER_RESTARTING'
            ? 'server-restarting'
            : // We were in a room and it's gone (server restarted, or it closed).
              err.code === 'ROOM_NOT_FOUND' && inRoom
              ? 'room-closed'
              : null;
    if (exit) {
      clearSession();
      wantedRoom = null;
      useGame.setState({ snapshot: null, exitReason: exit, error: null, pending: false });
      return;
    }
    useGame.setState({ error: { ...err, at: Date.now() }, pending: false });
  });
}

/** Opens the connection (once). Safe to call from any page. */
export function connect() {
  bindSocket();
  const socket = getSocket();
  if (!socket.connected && !socket.active) {
    useGame.setState({ connection: 'connecting' });
    socket.connect();
  }
  return socket;
}

/**
 * If we hold a seat in the room we want, ask the server for it back. Runs on
 * every (re)connect: a new connection is a stranger to the server, even if we
 * still have an old snapshot on screen (e.g. the server restarted).
 */
function reclaimSeat() {
  const session = loadSession();
  if (!wantedRoom || session?.roomCode !== wantedRoom) return;
  getSocket().emit('JOIN_ROOM', {
    roomCode: wantedRoom,
    playerName: '',
    avatarId: 'avatar_01',
    isHostScreen: false,
    reconnectToken: session.sessionToken,
  });
}

/**
 * Called by the room page. Returns 'in-room' if this tab is already seated,
 * 'reclaiming' if a saved seat is being reclaimed, or 'needs-join' if the
 * player still has to enter a name.
 */
export function enterRoom(roomCode: string): 'in-room' | 'reclaiming' | 'needs-join' {
  connect();
  wantedRoom = roomCode;
  if (useGame.getState().snapshot?.roomCode === roomCode) return 'in-room';
  if (loadSession()?.roomCode === roomCode) {
    if (getSocket().connected) reclaimSeat();
    return 'reclaiming';
  }
  return 'needs-join';
}

function rejoinScreen() {
  if (!wantedScreen) return;
  getSocket().emit('JOIN_ROOM', {
    roomCode: wantedScreen.code,
    playerName: '',
    avatarId: 'avatar_01',
    isHostScreen: true,
    password: wantedScreen.password || undefined,
  });
}

/**
 * TV / host screen (M8): show a room's table on this tab without taking a
 * seat. Works for anyone with the code (and the password, if there is one).
 */
export function enterScreen(roomCode: string, password?: string) {
  connect();
  wantedScreen = { code: normalizeCode(roomCode), password };
  useGame.setState({ pending: true, error: null, exitReason: null });
  if (getSocket().connected) rejoinScreen();
}

export function leaveScreen() {
  if (!wantedScreen) return;
  wantedScreen = null;
  getSocket().emit('LEAVE_ROOM');
  useGame.setState({ table: null, pending: false });
}

/** Room codes are stored and compared upper-case. */
export const normalizeCode = (code: string) => code.trim().toUpperCase();

// ─── Actions ─────────────────────────────────────────────────────────────────

/** Leaves the current room (if any) before creating or joining another. */
function leaveCurrentRoom() {
  if (useGame.getState().snapshot) {
    getSocket().emit('LEAVE_ROOM');
    useGame.setState({ snapshot: null });
  }
  clearSession();
}

export function createRoom(name: string, settings: Partial<RoomSettings> = {}) {
  const socket = connect();
  leaveCurrentRoom();
  pendingName = name;
  useGame.setState({ pending: true, error: null, exitReason: null });
  socket.emit('CREATE_ROOM', { hostPlayerName: name, avatarId: 'avatar_01', settings });
}

export function joinRoom(roomCode: string, name: string, password?: string) {
  const socket = connect();
  const code = normalizeCode(roomCode);
  if (useGame.getState().snapshot?.roomCode !== code) leaveCurrentRoom();
  wantedRoom = code;
  pendingName = name;
  useGame.setState({ pending: true, error: null, exitReason: null });
  socket.emit('JOIN_ROOM', {
    roomCode: code,
    playerName: name,
    password: password || undefined,
    avatarId: 'avatar_01',
    isHostScreen: false,
  });
}

export function leaveRoom() {
  getSocket().emit('LEAVE_ROOM');
  wantedRoom = null;
  clearSession();
  useGame.setState({ snapshot: null });
}

export const startGame = () => getSocket().emit('START_GAME');

/** Plays your answer. With Double Down, `secondAnswerIds` is your second, separate answer. */
export const submitCards = (
  whiteCardIds: string[],
  wildOverrides: WildCardOverride[] = [],
  secondAnswerIds: string[] = [],
) => {
  play('SFX_CARD_SLIDE');
  getSocket().emit('SUBMIT_CARD', {
    whiteCardIds,
    isDoubleDown: secondAnswerIds.length > 0,
    doubleDownWhiteCardIds: secondAnswerIds,
    wildOverrides,
  });
};

// ─── Mods (M4) ───────────────────────────────────────────────────────────────

export const activatePowerUp = (powerUpId: string, targetPlayerId?: string) =>
  getSocket().emit('ACTIVATE_POWERUP', { powerUpId, targetPlayerId });
/** Burn a power-up: one in your tray, or the new 6th card. */
export const discardPowerUp = (discardedPowerUpId: string) =>
  getSocket().emit('DISCARD_POWERUP', { discardedPowerUpId });
export const playNope = (reactionId: string) => getSocket().emit('PLAY_NOPE', { reactionId });
export const sideDeckDraw = () => {
  play('SFX_CARD_DRAW');
  getSocket().emit('SIDE_DECK_DRAW');
};
export const resolveWhiteChoice = (keepCardIds: string[]) =>
  getSocket().emit('RESOLVE_WHITE_CHOICE', { keepCardIds });
export const placeWager = (wager: number) => getSocket().emit('PLACE_WAGER', { wager });
export const pickFinalists = (ids: [string, string]) =>
  getSocket().emit('JUDGE_PICK_FINALISTS', { finalistSubmissionIds: ids });
export const castVetoVote = (voteToOverrule: boolean) =>
  getSocket().emit('CAST_VETO_VOTE', { voteToOverrule });
export const accuse = (playerId: string) => getSocket().emit('ACCUSE', { playerId });
export const choosePrompt = (blackCardId: string) => getSocket().emit('CHOOSE_PROMPT', { blackCardId });
/** Unhinged Debate: null keeps the original winner. */
export const debateVerdict = (submissionId: string | null) =>
  getSocket().emit('DEBATE_VERDICT', { submissionId });

export const pickWinner = (submissionId: string) =>
  getSocket().emit('JUDGE_PICK_WINNER', { submissionId });

export const forcePickForAfkJudge = () =>
  getSocket().emit('TRIGGER_AFK_ACTION', { action: 'ASSIGN_RANDOM' });

export const kickPlayer = (playerId: string) => getSocket().emit('KICK_PLAYER', { playerId });

export const updateSettings = (settings: Partial<RoomSettings>) =>
  getSocket().emit('UPDATE_SETTINGS', { settings });

export const playAgain = () => getSocket().emit('PLAY_AGAIN');

export const dismissError = () => useGame.setState({ error: null });

/** Base URL of the game server's HTTP API (same host as the socket). */
export const SERVER_URL = process.env.NEXT_PUBLIC_WS_URL || 'http://localhost:3001';

// =============================================================================
// socketHandler.ts — Socket.io Event Handler Registration
//
// Bridges the pure GameRoom engine with Socket.io by:
//   1. Listening for client events on each socket.
//   2. Calling the appropriate GameRoom method.
//   3. Dispatching the returned GameEvents as Socket.io emits.
//
// Timer management (submission timeouts, veto windows) lives here because
// the engine itself is timer-free for testability.
//
// See: docs/WEBSOCKET_PROTOCOL.md
// =============================================================================

import type { Server, Socket } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '@ras/shared';
import { GamePhase, GameMod, EventCardType, GAME_DEFAULTS } from '@ras/shared';
import { roomManager } from './engine';
import type { GameEvent } from './engine';
import { deckService } from './services/deckService';

type TypedServer = Server<ClientToServerEvents, ServerToClientEvents>;
type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

// ─── Event Dispatcher ────────────────────────────────────────────────────────

/**
 * Takes an array of GameEvents from the engine and dispatches them
 * as actual Socket.io emits.
 */
function dispatchEvents(
  io: TypedServer,
  events: GameEvent[],
  roomCode: string,
): void {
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

function clearRoomTimer(roomCode: string): void {
  const timer = roomTimers.get(roomCode);
  if (timer) {
    clearTimeout(timer);
    roomTimers.delete(roomCode);
  }
}

function setRoomTimer(roomCode: string, seconds: number, callback: () => void): void {
  clearRoomTimer(roomCode);
  const timer = setTimeout(callback, seconds * 1000);
  roomTimers.set(roomCode, timer);
}

// ═══════════════════════════════════════════════════════════════════════════════
// HANDLER REGISTRATION
// ═══════════════════════════════════════════════════════════════════════════════

export function registerSocketHandlers(io: TypedServer): void {
  io.on('connection', (socket: TypedSocket) => {
    console.log(`[+] Player connected: ${socket.id}`);

    // ── CREATE_ROOM ────────────────────────────────────────────────────
    socket.on('CREATE_ROOM', async (payload) => {
      try {
        const hostName = payload.hostPlayerName?.trim();
        if (!hostName) {
          socket.emit('ERROR', { code: 'INVALID_NAME', message: 'Host name is required.' });
          return;
        }

        const room = roomManager.createRoom(payload.settings);

        const deckIds =
          room.settings.selectedDeckIds.length > 0
            ? room.settings.selectedDeckIds
            : ['deck_us'];

        const allBlack: Array<{ id: string; text: string; pickCount: number }> = [];
        const allWhite: Array<{ id: string; text: string }> = [];

        for (const deckId of deckIds) {
          const deck = await deckService.getDeckById(deckId);
          if (deck) {
            allBlack.push(
              ...deck.blackCards.map((c) => ({
                id: c.id,
                text: c.text,
                pickCount: c.pickCount,
              })),
            );
            allWhite.push(
              ...deck.whiteCards.map((c) => ({
                id: c.id,
                text: c.text,
              })),
            );
          }
        }

        if (allBlack.length === 0 || allWhite.length === 0) {
          roomManager.deleteRoom(room.roomCode);
          socket.emit('ERROR', {
            code: 'INSUFFICIENT_CARDS',
            message: 'Selected decks must contain both Black and White cards.',
          });
          return;
        }

        room.loadCards(allBlack, allWhite);

        const { player, events } = room.addPlayer(
          socket.id,
          hostName,
          payload.avatarId,
        );

        socket.join(room.roomCode);
        roomManager.registerSocket(socket.id, room.roomCode, player.id);

        socket.emit('ROOM_CREATED', {
          roomCode: room.roomCode,
          playerId: player.id,
          sessionToken: player.sessionToken,
          settings: room.settings,
        });

        dispatchEvents(io, events, room.roomCode);
      } catch (err) {
        console.error('Error creating room:', err);
        socket.emit('ERROR', { code: 'CREATE_ROOM_FAILED', message: 'Could not create room.' });
      }
    });

    // ── JOIN_ROOM ──────────────────────────────────────────────────────
    socket.on('JOIN_ROOM', (payload) => {
      const normalizedCode = payload.roomCode?.trim().toUpperCase();
      const room = roomManager.getRoom(normalizedCode);
      if (!room) {
        socket.emit('ERROR', { code: 'ROOM_NOT_FOUND', message: 'Room not found.' });
        return;
      }

      // Check returning player reconnection token first (supports mid-game reconnects)
      if (payload.reconnectToken) {
        const reconnected = room.reconnectPlayer(socket.id, payload.reconnectToken);
        if (reconnected) {
          socket.join(room.roomCode);
          roomManager.registerSocket(socket.id, room.roomCode, reconnected.player.id);
          dispatchEvents(io, reconnected.events, room.roomCode);
          return;
        }
      }

      const playerName = payload.playerName?.trim();
      if (!playerName) {
        socket.emit('ERROR', { code: 'INVALID_NAME', message: 'Player name is required.' });
        return;
      }

      if (room.phase !== GamePhase.LOBBY) {
        socket.emit('ERROR', {
          code: 'GAME_IN_PROGRESS',
          message: 'Game already in progress.',
        });
        return;
      }

      if (room.players.size >= room.settings.maxPlayers) {
        socket.emit('ERROR', { code: 'ROOM_FULL', message: 'Room is full.' });
        return;
      }

      if (room.settings.password && payload.password !== room.settings.password) {
        socket.emit('ERROR', {
          code: 'WRONG_PASSWORD',
          message: 'Incorrect room password.',
        });
        return;
      }

      const { player, events } = room.addPlayer(
        socket.id,
        playerName,
        payload.avatarId,
      );

      socket.join(room.roomCode);
      roomManager.registerSocket(socket.id, room.roomCode, player.id);

      dispatchEvents(io, events, room.roomCode);
    });

    // ── START_GAME ─────────────────────────────────────────────────────
    socket.on('START_GAME', () => {
      const ctx = roomManager.getBySocketId(socket.id);
      if (!ctx) return;
      const { room, playerId } = ctx;

      const player = room.players.get(playerId);
      if (!player?.isHost) {
        socket.emit('ERROR', { code: 'NOT_HOST', message: 'Only the host can start.' });
        return;
      }

      if (room.phase !== GamePhase.LOBBY) {
        socket.emit('ERROR', { code: 'ALREADY_STARTED', message: 'Game already started.' });
        return;
      }

      if (room.getActivePlayers().length < GAME_DEFAULTS.MIN_PLAYERS) {
        socket.emit('ERROR', {
          code: 'NOT_ENOUGH_PLAYERS',
          message: `At least ${GAME_DEFAULTS.MIN_PLAYERS} players are required to start.`,
        });
        return;
      }

      if (room.cardPool.totalBlack === 0 || room.cardPool.totalWhite < room.players.size * room.settings.handSize) {
        socket.emit('ERROR', {
          code: 'INSUFFICIENT_CARDS',
          message: 'Not enough cards in the selected decks for this lobby size.',
        });
        return;
      }

      const events = room.startGame();
      dispatchEvents(io, events, room.roomCode);

      if ((room.phase as GamePhase) === GamePhase.SUBMISSION) {
        startSubmissionTimer(io, room.roomCode);
      }
    });

    // ── SUBMIT_CARD ────────────────────────────────────────────────────
    socket.on('SUBMIT_CARD', (payload) => {
      const ctx = roomManager.getBySocketId(socket.id);
      if (!ctx) return;
      const { room, playerId } = ctx;

      const events = room.submitCards(
        playerId,
        payload.whiteCardIds,
        payload.isDoubleDown,
        payload.wildOverrides ?? [],
      );
      dispatchEvents(io, events, room.roomCode);

      if (room.phase !== GamePhase.SUBMISSION) {
        clearRoomTimer(room.roomCode);
        if (room.phase === GamePhase.INTERCEPTION) {
          // If neither POWERUPS nor THE_AUCTION is active, advance directly to deliberation
          if (room.hasMod(GameMod.POWERUPS) || room.hasMod(GameMod.THE_AUCTION)) {
            startInterceptionTimer(io, room.roomCode);
          } else {
            const delibEvents = room.advanceToDeliberation();
            dispatchEvents(io, delibEvents, room.roomCode);
          }
        }
      }
    });

    // ── SIDE_DECK_DRAW ─────────────────────────────────────────────────
    socket.on('SIDE_DECK_DRAW', () => {
      const ctx = roomManager.getBySocketId(socket.id);
      if (!ctx) return;
      const { room, playerId } = ctx;

      const events = room.sideDeckDraw(playerId);
      dispatchEvents(io, events, room.roomCode);
    });

    // ── ACTIVATE_POWERUP ───────────────────────────────────────────────
    socket.on('ACTIVATE_POWERUP', (payload) => {
      const ctx = roomManager.getBySocketId(socket.id);
      if (!ctx) return;
      const { room, playerId } = ctx;

      const events = room.activatePowerUp(
        playerId,
        payload.powerUpId,
        payload.targetPlayerId,
      );
      dispatchEvents(io, events, room.roomCode);
    });

    // ── DISCARD_POWERUP ────────────────────────────────────────────────
    socket.on('DISCARD_POWERUP', (payload) => {
      const ctx = roomManager.getBySocketId(socket.id);
      if (!ctx) return;
      const { room, playerId } = ctx;

      const events = room.discardPowerUp(playerId, payload.discardedPowerUpId);
      dispatchEvents(io, events, room.roomCode);
    });

    // ── JUDGE_PICK_WINNER ──────────────────────────────────────────────
    socket.on('JUDGE_PICK_WINNER', (payload) => {
      const ctx = roomManager.getBySocketId(socket.id);
      if (!ctx) return;
      const { room, playerId } = ctx;

      if (playerId !== room.currentJudgeId) {
        socket.emit('ERROR', { code: 'NOT_JUDGE', message: 'Only the judge can pick.' });
        return;
      }

      const events = room.judgePickWinner(payload.submissionId);
      dispatchEvents(io, events, room.roomCode);
      clearRoomTimer(room.roomCode);

      if (room.phase === GamePhase.VERDICT_AND_VETO) {
        startVetoTimer(io, room.roomCode);
      } else if ((room.phase as GamePhase) === GamePhase.SUBMISSION) {
        startSubmissionTimer(io, room.roomCode);
      }
    });

    // ── JUDGE_MARK_WORST ───────────────────────────────────────────────
    socket.on('JUDGE_MARK_WORST', (payload) => {
      const ctx = roomManager.getBySocketId(socket.id);
      if (!ctx) return;
      const { room, playerId } = ctx;

      if (playerId !== room.currentJudgeId) {
        socket.emit('ERROR', { code: 'NOT_JUDGE', message: 'Only the judge can mark worst.' });
        return;
      }

      const events = room.judgeMarkWorst(payload.submissionId);
      dispatchEvents(io, events, room.roomCode);
    });

    // ── JUDGE_PICK_FINALISTS (Defense Attorney) ────────────────────────
    socket.on('JUDGE_PICK_FINALISTS', (payload) => {
      const ctx = roomManager.getBySocketId(socket.id);
      if (!ctx) return;
      const { room, playerId } = ctx;

      if (playerId !== room.currentJudgeId) {
        socket.emit('ERROR', { code: 'NOT_JUDGE', message: 'Only the judge can pick.' });
        return;
      }

      const events = room.judgePickFinalists(payload.finalistSubmissionIds);
      dispatchEvents(io, events, room.roomCode);

      setRoomTimer(room.roomCode, room.settings.defenseTimerSeconds, () => {
        // After defense time, judge confirms final winner
      });
    });

    // ── CAST_VETO_VOTE ─────────────────────────────────────────────────
    socket.on('CAST_VETO_VOTE', (payload) => {
      const ctx = roomManager.getBySocketId(socket.id);
      if (!ctx) return;
      const { room, playerId } = ctx;

      room.castVetoVote(playerId, payload.voteToOverrule);
    });

    // ── TRIGGER_AFK_ACTION ─────────────────────────────────────────────
    socket.on('TRIGGER_AFK_ACTION', (payload) => {
      const ctx = roomManager.getBySocketId(socket.id);
      if (!ctx) return;
      const { room } = ctx;

      if (payload.action === 'ASSIGN_RANDOM' && room.phase === GamePhase.DELIBERATION) {
        const subs = Array.from(room.submissions.values());
        if (subs.length > 0) {
          const randomSub = subs[Math.floor(Math.random() * subs.length)];
          const events = room.judgePickWinner(randomSub.submissionId);
          dispatchEvents(io, events, room.roomCode);
          clearRoomTimer(room.roomCode);

          if ((room.phase as GamePhase) === GamePhase.VERDICT_AND_VETO) {
            startVetoTimer(io, room.roomCode);
          } else if ((room.phase as GamePhase) === GamePhase.SUBMISSION) {
            startSubmissionTimer(io, room.roomCode);
          }
        }
      }
    });

    // ── CHAT_MESSAGE ───────────────────────────────────────────────────
    socket.on('CHAT_MESSAGE', (payload) => {
      const ctx = roomManager.getBySocketId(socket.id);
      if (!ctx) return;
      const { room } = ctx;

      io.to(room.roomCode).emit('CHAT_MESSAGE', payload);
    });

    // ── DISCONNECT ─────────────────────────────────────────────────────
    socket.on('disconnect', (reason) => {
      console.log(`[-] Player disconnected: ${socket.id} (${reason})`);

      const ctx = roomManager.unregisterSocket(socket.id);
      if (!ctx) return;
      const { room, playerId } = ctx;

      const prevPhase = room.phase;
      const events = room.disconnectPlayer(playerId);
      dispatchEvents(io, events, room.roomCode);

      const activePlayers = room.getActivePlayers();
      if (activePlayers.length === 0) {
        clearRoomTimer(room.roomCode);
        roomManager.deleteRoom(room.roomCode);
        console.log(`[x] Room ${room.roomCode} deleted (empty).`);
        return;
      }

      if (prevPhase === GamePhase.SUBMISSION && room.phase === GamePhase.INTERCEPTION) {
        clearRoomTimer(room.roomCode);
        if (room.hasMod(GameMod.POWERUPS) || room.hasMod(GameMod.THE_AUCTION)) {
          startInterceptionTimer(io, room.roomCode);
        } else {
          const delibEvents = room.advanceToDeliberation();
          dispatchEvents(io, delibEvents, room.roomCode);
        }
      } else if (room.phase === GamePhase.GAME_OVER) {
        clearRoomTimer(room.roomCode);
      }
    });
  });
}

// ─── Timer Helpers ───────────────────────────────────────────────────────────

function startSubmissionTimer(io: TypedServer, roomCode: string): void {
  const room = roomManager.getRoom(roomCode);
  if (!room) return;

  let timerSeconds = room.hasMod(GameMod.SPEEDRUN)
    ? GAME_DEFAULTS.SPEEDRUN_TIMER
    : room.settings.turnTimerSeconds;

  if (room.activeEventCard?.type === EventCardType.RUSH_HOUR) {
    timerSeconds = Math.max(5, Math.floor(timerSeconds / 2));
  }

  setRoomTimer(roomCode, timerSeconds, () => {
    if (room.phase !== GamePhase.SUBMISSION) return;

    for (const p of room.getParticipatingPlayers()) {
      if (p.id === room.currentJudgeId) continue;
      if (room.submissions.has(p.id)) continue;

      const pickCount = room.currentBlackCard?.pickCount ?? 1;
      // Prefer standard white cards for auto-submit
      const normalCards = p.hand.filter((c) => !c.wildType);
      const sourcePool = normalCards.length >= pickCount ? normalCards : p.hand;
      const autoCards = sourcePool.slice(0, Math.min(pickCount, sourcePool.length));

      if (autoCards.length > 0) {
        const wildOverrides = autoCards
          .filter((c) => c.wildType === 'BLANK')
          .map((c) => ({ cardId: c.id, customText: '[Auto-submitted]' }));

        const events = room.submitCards(
          p.id,
          autoCards.map((c) => c.id),
          false,
          wildOverrides,
        );
        dispatchEvents(io, events, roomCode);
      }
    }

    if (room.phase === GamePhase.SUBMISSION) {
      const events = room.advanceToDeliberation();
      dispatchEvents(io, events, roomCode);
    } else if (room.phase === GamePhase.INTERCEPTION) {
      if (room.hasMod(GameMod.POWERUPS) || room.hasMod(GameMod.THE_AUCTION)) {
        startInterceptionTimer(io, roomCode);
      } else {
        const events = room.advanceToDeliberation();
        dispatchEvents(io, events, roomCode);
      }
    }
  });
}

function startInterceptionTimer(io: TypedServer, roomCode: string): void {
  const room = roomManager.getRoom(roomCode);
  if (!room) return;

  setRoomTimer(roomCode, 5, () => {
    if (room.phase !== GamePhase.INTERCEPTION) return;
    const events = room.advanceToDeliberation();
    dispatchEvents(io, events, roomCode);
  });
}

function startVetoTimer(io: TypedServer, roomCode: string): void {
  const room = roomManager.getRoom(roomCode);
  if (!room) return;

  setRoomTimer(roomCode, GAME_DEFAULTS.DEFAULT_VETO_TIMER, () => {
    if (room.phase !== GamePhase.VERDICT_AND_VETO) return;
    const events = room.resolveVerdict();
    dispatchEvents(io, events, roomCode);

    if ((room.phase as GamePhase) === GamePhase.SUBMISSION) {
      startSubmissionTimer(io, roomCode);
    }
  });
}

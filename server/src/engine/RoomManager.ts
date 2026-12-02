// =============================================================================
// RoomManager.ts — Active Room Registry
//
// Singleton registry that tracks all active GameRoom instances.
// The Socket.io gateway uses this to look up rooms by code or player ID.
// =============================================================================

import { GameRoom } from './GameRoom';
import type { InternalPlayer } from './GameRoom';
import { RoomVisibility, GamePhase, PlayerStatus, GAME_DEFAULTS } from '@ras/shared';
import type { RoomSettings, RoomInfo, PublicRoomSummary } from '@ras/shared';
import type { GameEvent } from './GameRoom';

export class RoomManager {
  /** All active rooms, keyed by room code. */
  private rooms: Map<string, GameRoom> = new Map();

  /** Reverse lookup: socketId → { roomCode, playerId }. */
  private socketToRoom: Map<string, { roomCode: string; playerId: string }> = new Map();

  // ── Room Lifecycle ───────────────────────────────────────────────────────

  /**
   * Creates a new room with the given settings.
   * Returns the GameRoom instance.
   */
  createRoom(settingsOverride?: Partial<RoomSettings>): GameRoom {
    // ~1M possible 4-char codes, so collisions are rare, but never overwrite a live room.
    for (let attempt = 0; attempt < 20; attempt++) {
      const room = new GameRoom(settingsOverride);
      if (!this.rooms.has(room.roomCode)) {
        this.rooms.set(room.roomCode, room);
        return room;
      }
    }
    throw new Error('Could not allocate a free room code');
  }

  /**
   * Retrieves a room by its code. Returns undefined if not found.
   */
  getRoom(roomCode: string): GameRoom | undefined {
    return this.rooms.get(roomCode);
  }

  /**
   * Removes a room (after game over or if empty).
   */
  deleteRoom(roomCode: string): void {
    const room = this.rooms.get(roomCode);
    if (!room) return;

    // Clean up socket mappings for all players in this room
    for (const player of room.players.values()) {
      this.socketToRoom.delete(player.socketId);
    }

    this.rooms.delete(roomCode);
  }

  // ── Player ↔ Socket Mapping ────────────────────────────────────────────

  /**
   * Registers a socket-to-room-and-player mapping.
   * Called after a player joins a room.
   */
  registerSocket(socketId: string, roomCode: string, playerId: string): void {
    this.socketToRoom.set(socketId, { roomCode, playerId });
  }

  /**
   * Looks up which room and player a socket belongs to.
   */
  getBySocketId(socketId: string): { room: GameRoom; playerId: string } | undefined {
    const mapping = this.socketToRoom.get(socketId);
    if (!mapping) return undefined;

    const room = this.rooms.get(mapping.roomCode);
    if (!room) return undefined;

    return { room, playerId: mapping.playerId };
  }

  /**
   * Removes a socket mapping (on disconnect).
   */
  unregisterSocket(socketId: string): { room: GameRoom; playerId: string } | undefined {
    const mapping = this.socketToRoom.get(socketId);
    if (!mapping) return undefined;

    this.socketToRoom.delete(socketId);

    const room = this.rooms.get(mapping.roomCode);
    if (!room) return undefined;

    return { room, playerId: mapping.playerId };
  }

  // ── Diagnostics ────────────────────────────────────────────────────────

  /** Returns the number of active rooms. */
  get activeRoomCount(): number {
    return this.rooms.size;
  }

  /** The public room list (GET /api/rooms): PUBLIC rooms only, no secrets. */
  getPublicRoomSummaries(): PublicRoomSummary[] {
    const list: PublicRoomSummary[] = [];
    for (const room of this.rooms.values()) {
      if (room.settings.visibility !== RoomVisibility.PUBLIC) continue;
      const players = Array.from(room.players.values());
      list.push({
        roomCode: room.roomCode,
        hostName: players.find((p) => p.isHost)?.name ?? '',
        playerCount: players.length,
        maxPlayers: room.settings.maxPlayers,
        phase: room.phase,
        activeMods: [...room.settings.activeMods],
        hasPassword: Boolean(room.settings.password),
        isJoinable: room.phase === GamePhase.LOBBY && players.length < room.settings.maxPlayers,
      });
    }
    return list;
  }

  /**
   * Housekeeping, run periodically by the socket layer:
   *  • removes players whose reconnect window has expired,
   *  • closes rooms nobody has been connected to for EMPTY_ROOM_GRACE_SECONDS,
   *  • closes finished rooms GAME_OVER_ROOM_TTL_MINUTES after the game ended.
   * Returns what happened so the caller can notify the remaining players.
   */
  sweep(now: number = Date.now()): Array<{ room: GameRoom; events: GameEvent[]; closed: boolean }> {
    const out: Array<{ room: GameRoom; events: GameEvent[]; closed: boolean }> = [];
    for (const room of Array.from(this.rooms.values())) {
      // Backup for the socket layer's host timer: hand over an absent host.
      const events = [...room.transferHostIfAbsent(now), ...room.purgeDisconnected(now)];

      const connected = Array.from(room.players.values()).some(
        (p) => p.status !== PlayerStatus.DISCONNECTED,
      );
      if (connected) room.emptySince = null;
      else room.emptySince ??= now;

      const abandoned =
        room.players.size === 0 ||
        (room.emptySince !== null &&
          now - room.emptySince >= GAME_DEFAULTS.EMPTY_ROOM_GRACE_SECONDS * 1000);
      const expired =
        room.phase === GamePhase.GAME_OVER &&
        room.gameOverAt !== null &&
        now - room.gameOverAt >= GAME_DEFAULTS.GAME_OVER_ROOM_TTL_MINUTES * 60_000;

      const closed = abandoned || expired;
      if (closed) this.deleteRoom(room.roomCode);
      if (closed || events.length > 0) out.push({ room, events, closed });
    }
    return out;
  }

  /** Returns public info for all rooms (for lobby listing). */
  getPublicRoomList(): RoomInfo[] {
    const list: RoomInfo[] = [];
    for (const room of this.rooms.values()) {
      if (room.settings.visibility === RoomVisibility.PUBLIC) {
        list.push(room.getRoomInfo());
      }
    }
    return list;
  }
}

/** Global singleton room manager instance. */
export const roomManager = new RoomManager();

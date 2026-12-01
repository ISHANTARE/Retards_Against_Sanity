// =============================================================================
// RoomManager.ts — Active Room Registry
//
// Singleton registry that tracks all active GameRoom instances.
// The Socket.io gateway uses this to look up rooms by code or player ID.
// =============================================================================

import { GameRoom } from './GameRoom';
import type { InternalPlayer } from './GameRoom';
import type { RoomSettings, RoomInfo } from '@ras/shared';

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
    // Avoid code collisions (extremely unlikely, but let's be safe)
    let room: GameRoom;
    let attempts = 0;
    do {
      room = new GameRoom(settingsOverride);
      attempts++;
    } while (this.rooms.has(room.roomCode) && attempts < 10);

    this.rooms.set(room.roomCode, room);
    return room;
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

  /** Returns public info for all rooms (for lobby listing). */
  getPublicRoomList(): RoomInfo[] {
    const list: RoomInfo[] = [];
    for (const room of this.rooms.values()) {
      if (room.settings.visibility === ('PUBLIC' as any)) {
        list.push(room.getRoomInfo());
      }
    }
    return list;
  }
}

/** Global singleton room manager instance. */
export const roomManager = new RoomManager();

// =============================================================================
// socket.ts — Socket.io client singleton
//
// Provides a fully-typed Socket.io client that connects to the game server.
// The socket is lazy-initialized and NOT auto-connected — call socket.connect()
// explicitly when the user is ready to join a game.
//
// See: docs/WEBSOCKET_PROTOCOL.md
// =============================================================================

import { io, type Socket } from 'socket.io-client';
import type { ServerToClientEvents, ClientToServerEvents } from '@ras/shared';

/** Fully-typed Socket.io client for the game. */
export type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const WS_URL = process.env.NEXT_PUBLIC_WS_URL || 'http://localhost:3001';

let socket: GameSocket | null = null;

/**
 * Returns the singleton Socket.io client instance.
 *
 * The socket is created with `autoConnect: false` — call `socket.connect()`
 * explicitly when the user enters a room.
 *
 * Socket.io handles reconnection automatically with exponential backoff
 * (1s → 2s → 4s → ... → 5s max), retrying indefinitely. This is essential
 * for free-tier hosting where the backend may cold-start.
 */
export function getSocket(): GameSocket {
  if (!socket) {
    socket = io(WS_URL, {
      autoConnect: false,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    }) as GameSocket;
  }
  return socket;
}

/**
 * Disconnects and destroys the current socket instance.
 * Call when leaving the game or during cleanup.
 */
export function destroySocket(): void {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

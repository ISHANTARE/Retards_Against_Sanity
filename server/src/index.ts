// =============================================================================
// Retards Against Sanity — Game Server Entry Point
//
// Express HTTP server + Socket.io WebSocket gateway.
// This is the authoritative game engine: clients never calculate game state.
//
// See: docs/WEBSOCKET_PROTOCOL.md
// =============================================================================

import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { decksRouter } from './routes/decks';
import { roomsRouter } from './routes/rooms';
import { registerSocketHandlers } from './socketHandler';
import { roomManager } from './engine';
import type { ClientToServerEvents, ServerToClientEvents } from '@ras/shared';

// ─── Configuration ───────────────────────────────────────────────────────────

const PORT = parseInt(process.env.PORT || '3001', 10);
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:3000';

// ─── Express + HTTP ──────────────────────────────────────────────────────────

const app = express();
app.use(cors({ origin: CLIENT_URL }));
app.use(express.json({ limit: '512kb' }));

const httpServer = createServer(app);

// ─── Socket.io ───────────────────────────────────────────────────────────────

const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  cors: {
    origin: CLIENT_URL,
    methods: ['GET', 'POST'],
  },
  // Heartbeat config — tuned for free-tier hosting stability
  pingInterval: 25000,
  pingTimeout: 20000,
  // No game message comes close to this; the 1 MB default invites abuse.
  maxHttpBufferSize: 16 * 1024,
});

// A stray rejected promise must not take down every game on the server.
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});

// ─── Health Endpoint ─────────────────────────────────────────────────────────
// See: docs/WEBSOCKET_PROTOCOL.md § 1.0
// The client pings this before opening a WebSocket to detect cold starts.

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    activeRooms: roomManager.activeRoomCount,
    version: '0.1.0',
    uptime: Math.floor(process.uptime()),
  });
});

// ─── REST API Routes ─────────────────────────────────────────────────────────

app.use('/api/decks', decksRouter);
app.use('/api/rooms', roomsRouter);

// ─── Catch-All 404 ───────────────────────────────────────────────────────────

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// ─── WebSocket Event Handlers ────────────────────────────────────────────────
// All game event handling (CREATE_ROOM, JOIN_ROOM, SUBMIT_CARD, etc.) is
// registered via the socketHandler module. See: src/socketHandler.ts

registerSocketHandlers(io);

// ─── Start Server ────────────────────────────────────────────────────────────

httpServer.listen(PORT, () => {
  console.log('');
  console.log('  🎮  Retards Against Sanity — Game Server');
  console.log(`  🌐  Listening on http://localhost:${PORT}`);
  console.log(`  🔗  Accepting clients from: ${CLIENT_URL}`);
  console.log(`  💚  Health check: http://localhost:${PORT}/health`);
  console.log('');
});

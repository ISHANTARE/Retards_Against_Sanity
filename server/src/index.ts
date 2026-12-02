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
import { prisma } from './db';
import { ensureOfficialDecks } from './seedOfficialDecks';
import type { ClientToServerEvents, ServerToClientEvents } from '@ras/shared';

// ─── Configuration ───────────────────────────────────────────────────────────

const PORT = parseInt(process.env.PORT || '3001', 10);
/**
 * Which sites may talk to this server. Comma-separated, e.g.
 * "https://ras.vercel.app,https://ras-git-main-you.vercel.app".
 */
const CLIENT_ORIGINS = (process.env.CLIENT_URL || 'http://localhost:3000')
  .split(',')
  .map((o) => o.trim().replace(/\/$/, ''))
  .filter(Boolean);

// ─── Express + HTTP ──────────────────────────────────────────────────────────

const app = express();
app.use(cors({ origin: CLIENT_ORIGINS }));
app.use(express.json({ limit: '512kb' }));

const httpServer = createServer(app);

// ─── Socket.io ───────────────────────────────────────────────────────────────

const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  cors: {
    origin: CLIENT_ORIGINS,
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

// ─── Graceful shutdown ───────────────────────────────────────────────────────
// Hosts (Render) send SIGTERM before a restart or deploy. Tell every player the
// game is ending, so their screen explains it instead of freezing.

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[${signal}] shutting down: telling ${roomManager.activeRoomCount} room(s)`);
  io.emit('ERROR', {
    code: 'SERVER_RESTARTING',
    message: 'The game server is restarting, so this game has ended. Start a new room in a minute.',
  });
  // Give the message a moment to go out, then close.
  setTimeout(() => {
    io.close();
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  }, 500);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// ─── Start Server ────────────────────────────────────────────────────────────

async function start() {
  // A fresh disk (e.g. Render's free tier after a restart) has no decks yet.
  await ensureOfficialDecks(prisma);

  httpServer.listen(PORT, () => {
    console.log('');
    console.log('  🎮  Retards Against Sanity — Game Server');
    console.log(`  🌐  Listening on port ${PORT}`);
    console.log(`  🔗  Accepting clients from: ${CLIENT_ORIGINS.join(', ')}`);
    console.log(`  💚  Health check: /health`);
    console.log('');
  });
}

start().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});

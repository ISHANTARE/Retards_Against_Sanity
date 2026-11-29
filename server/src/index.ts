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
import type { ClientToServerEvents, ServerToClientEvents } from '@ras/shared';

// ─── Configuration ───────────────────────────────────────────────────────────

const PORT = parseInt(process.env.PORT || '3001', 10);
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:3000';

// ─── Express + HTTP ──────────────────────────────────────────────────────────

const app = express();
app.use(cors({ origin: CLIENT_URL }));
app.use(express.json());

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
});

// ─── Health Endpoint ─────────────────────────────────────────────────────────
// See: docs/WEBSOCKET_PROTOCOL.md § 1.0
// The client pings this before opening a WebSocket to detect cold starts.

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    activeRooms: 0, // TODO: Wire to room manager in Phase 5
    version: '0.1.0',
    uptime: Math.floor(process.uptime()),
  });
});

// ─── REST API Routes ─────────────────────────────────────────────────────────

app.use('/api/decks', decksRouter);

// ─── Catch-All 404 ───────────────────────────────────────────────────────────

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// ─── WebSocket Connection Handler ────────────────────────────────────────────

io.on('connection', (socket) => {
  console.log(`[+] Player connected: ${socket.id}`);

  // ── All game event handlers will be registered here in Phase 3+ ──
  // e.g. socket.on('CREATE_ROOM', (payload) => { ... });
  //      socket.on('JOIN_ROOM', (payload) => { ... });
  //      socket.on('SUBMIT_CARD', (payload) => { ... });

  socket.on('disconnect', (reason) => {
    console.log(`[-] Player disconnected: ${socket.id} (${reason})`);
  });
});

// ─── Start Server ────────────────────────────────────────────────────────────

httpServer.listen(PORT, () => {
  console.log('');
  console.log('  🎮  Retards Against Sanity — Game Server');
  console.log(`  🌐  Listening on http://localhost:${PORT}`);
  console.log(`  🔗  Accepting clients from: ${CLIENT_URL}`);
  console.log(`  💚  Health check: http://localhost:${PORT}/health`);
  console.log('');
});

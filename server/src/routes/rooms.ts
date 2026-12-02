// =============================================================================
// rooms.ts — Public room list
//
// GET /api/rooms → { rooms: PublicRoomSummary[] }
// Only PUBLIC rooms are listed, with no passwords or player secrets.
// See: docs/WEBSOCKET_PROTOCOL.md §7.5
// =============================================================================

import { Router } from 'express';
import { roomManager } from '../engine';

export const roomsRouter = Router();

roomsRouter.get('/', (_req, res) => {
  res.json({ rooms: roomManager.getPublicRoomSummaries() });
});

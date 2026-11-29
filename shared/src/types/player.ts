// =============================================================================
// player.ts — Player state and hand types
// =============================================================================

import type { WhiteCard, PowerUpCard } from './cards';

/** Player connection / participation status. */
export enum PlayerStatus {
  CONNECTED = 'CONNECTED',
  DISCONNECTED = 'DISCONNECTED',
  SPECTATING = 'SPECTATING',
  AFK = 'AFK',
}

/**
 * Public player state visible to all clients in the room.
 * This is broadcast to everyone — no secret information here.
 */
export interface Player {
  id: string;
  name: string;
  avatarId: string;
  score: number;
  status: PlayerStatus;
  isHost: boolean;
  isJudge: boolean;
  /** Consecutive rounds without winning — tracked for Survival Mode. */
  consecutiveLosses: number;
  /** Current maximum hand size (can shrink in Survival Mode). */
  handSize: number;
}

/**
 * Private hand state sent only to the owning player.
 * Never broadcast to other clients — this is secret information.
 */
export interface PlayerHand {
  whiteCards: WhiteCard[];
  powerUps: PowerUpCard[];
  /** False if the player has 0 points (can't afford the 1-pt side-deck cost). */
  sideDeckDrawAvailable: boolean;
}

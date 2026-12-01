// =============================================================================
// player.ts — Player state and hand types
// =============================================================================

import type { WhiteCard, PowerUpCard, CharacterCard } from './cards';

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
  /** Current maximum hand size (can shrink in Survival Mode or Hand Shackle). */
  handSize: number;
  /** Strikes accumulated in Last Man Standing mode (3 strikes = eliminated). */
  strikes: number;
  /** True if eliminated in Last Man Standing mode (spectating rest of match). */
  isEliminated: boolean;
  /** Public Character Card (null if none or if secret like The Traitor). */
  activeCharacterCard: CharacterCard | null;
}

/**
 * Private hand state sent only to the owning player.
 * Never broadcast to other clients — this is secret information.
 */
export interface PlayerHand {
  whiteCards: WhiteCard[];
  powerUps: PowerUpCard[];
  /** Remaining Double Down charges (1 by default if THE_DOUBLE_DOWN mod is active). */
  doubleDownCharges: number;
  /** Assigned Character Card (includes secret roles like The Traitor). */
  assignedCharacterCard: CharacterCard | null;
  /** False if the player has 0 points (can't afford the 1-pt side-deck cost). */
  sideDeckDrawAvailable: boolean;
}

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
  /** Wearing the Cone of Shame (shown next to their name). */
  hasCone: boolean;
  /** Rounds won in a row (judging doesn't break a streak; losing does). */
  winStreak: number;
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
  /** True if a side-deck pull is allowed right now (mod on, unused this round, affordable, hand not full). */
  sideDeckDrawAvailable: boolean;
  /** Pulled white cards waiting for the player to pick which to keep (hand cap reached). */
  pendingWhiteChoice: WhiteCardChoice | null;
  /** A 6th power-up waiting to be kept (burning a slot) or burned. */
  pendingPowerUp: PowerUpCard | null;
}

/** Pulled white cards that don't all fit under the hand cap. */
export interface WhiteCardChoice {
  offeredCards: WhiteCard[];
  /** How many of the offered cards the player may keep. */
  keepCount: number;
}

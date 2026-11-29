// =============================================================================
// cards.ts — Card, deck, power-up, and submission types
// =============================================================================

import type { AnimationCue, AudioCue } from './game';

/**
 * All available power-up types in the game.
 * See: docs/GAME_DESIGN_DOCUMENT.md § 4.2
 */
export enum PowerUpType {
  EMP_JAMMER = 'EMP_JAMMER',
  NOPE = 'NOPE',
  HAND_KNOCKOUT = 'HAND_KNOCKOUT',
  REVERSE_CARD = 'REVERSE_CARD',
  STEAL_YOUR_ANSWER = 'STEAL_YOUR_ANSWER',
  NUCLEAR_OPTION = 'NUCLEAR_OPTION',
  CARD_MULLIGAN = 'CARD_MULLIGAN',
  XRAY_SPECS = 'XRAY_SPECS',
  DOUBLE_DOWN = 'DOUBLE_DOWN',
  TINFOIL_HAT = 'TINFOIL_HAT',
  BLACK_MARKET_PASS = 'BLACK_MARKET_PASS',
}

/** A black prompt card with one or more blanks to fill. */
export interface BlackCard {
  id: string;
  /** Contains blanks rendered as _______ (e.g. "I never thought _______ would be so delicious.") */
  text: string;
  /** Number of white cards the player must submit (usually 1, sometimes 2). */
  pickCount: number;
}

/** A white answer card. */
export interface WhiteCard {
  id: string;
  text: string;
}

/** A power-up card held in a player's inventory (max 5). */
export interface PowerUpCard {
  id: string;
  type: PowerUpType;
  name: string;
  description: string;
}

/**
 * Static definition of a power-up's metadata and presentation cues.
 * Used in the POWERUP_REGISTRY constant (see: shared/src/constants/powerups.ts).
 */
export interface PowerUpDefinition {
  type: PowerUpType;
  name: string;
  description: string;
  emoji: string;
  category:
    | 'disruption'
    | 'counter'
    | 'attack'
    | 'mutator'
    | 'heist'
    | 'reset'
    | 'economy'
    | 'intel'
    | 'gamble'
    | 'defense';
  /** Which game phase this power-up can be activated in. */
  timing:
    | 'ROUND_INIT'
    | 'INSTANT'
    | 'SUBMISSION'
    | 'INTERCEPTION'
    | 'POST_JUDGING'
    | 'PASSIVE'
    | 'ANY';
  animationCue: AnimationCue;
  audioCue: AudioCue;
}

/** A player's card submission for a round. */
export interface Submission {
  submissionId: string;
  playerId: string;
  whiteCards: WhiteCard[];
  isDoubleDown: boolean;
}

/** Lightweight deck metadata for browsing and selection in the lobby. */
export interface DeckInfo {
  id: string;
  name: string;
  description: string;
  isOfficial: boolean;
  isPublic: boolean;
  blackCardCount: number;
  whiteCardCount: number;
  authorName?: string;
}

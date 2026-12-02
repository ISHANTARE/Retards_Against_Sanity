// =============================================================================
// cards.ts — Card, deck, power-up, event, character, wild, and submission types
// =============================================================================

import type { AnimationCue, AudioCue } from './game';

/**
 * The 3 functional groups for Power-Up cards:
 * - MODIFIER: Alters how answers must be submitted or staked
 * - CHAOS: Disrupts opponents, resets state, counters, or peeks
 * - PUNISHMENT: Inflicts penalties on losing or targeted players
 */
export type PowerUpGroup = 'MODIFIER' | 'CHAOS' | 'PUNISHMENT';

/**
 * All available power-up types in the game.
 * See: docs/GAME_DESIGN_DOCUMENT.md § 4.2
 */
export enum PowerUpType {
  // ── Modifier Power-Ups ───────────────────────────────────────────────────
  DOUBLE_DOWN = 'DOUBLE_DOWN',
  RHYME_TIME = 'RHYME_TIME',

  // ── Chaos Power-Ups ──────────────────────────────────────────────────────
  EMP_JAMMER = 'EMP_JAMMER',
  NOPE = 'NOPE',
  HAND_KNOCKOUT = 'HAND_KNOCKOUT',
  REVERSE_CARD = 'REVERSE_CARD',
  STEAL_YOUR_ANSWER = 'STEAL_YOUR_ANSWER',
  NUCLEAR_OPTION = 'NUCLEAR_OPTION',
  CARD_MULLIGAN = 'CARD_MULLIGAN',
  XRAY_SPECS = 'XRAY_SPECS',
  TINFOIL_HAT = 'TINFOIL_HAT',
  BLACK_MARKET_PASS = 'BLACK_MARKET_PASS',

  // ── Punishment Power-Ups ─────────────────────────────────────────────────
  HAND_SHACKLE = 'HAND_SHACKLE',
  CONE_OF_SHAME = 'CONE_OF_SHAME',
}

/**
 * Special Wild White Card types (live in the White Card hand when WILD_CARDS is enabled).
 */
export type WildCardType = 'BLANK' | 'IMPERSONATE';

/**
 * Table-wide Event Card types (drawn alongside the Black Card in ROUND_INIT).
 */
export enum EventCardType {
  COMMUNIST_ROUND = 'COMMUNIST_ROUND',
  DOUBLE_JEOPARDY = 'DOUBLE_JEOPARDY',
  WORST_ANSWER_WINS = 'WORST_ANSWER_WINS',
  EXTRA_DRAW = 'EXTRA_DRAW',
  RUSH_HOUR = 'RUSH_HOUR',
}

/**
 * Visual Character / Role Card types (assigned when Judge is selected).
 */
export enum CharacterCardType {
  // Judge Personas (Villain Mode / Character Cards)
  GORDON_RAMSAY = 'GORDON_RAMSAY',
  VICTORIAN_ARISTOCRAT = 'VICTORIAN_ARISTOCRAT',
  STRICT_HR = 'STRICT_HR',
  CONSPIRACY_THEORIST = 'CONSPIRACY_THEORIST',

  // Player Roles (The Traitor / Character Cards)
  THE_TRAITOR = 'THE_TRAITOR',
  THE_HECKLER = 'THE_HECKLER',
  THE_GAMBLER = 'THE_GAMBLER',
  THE_DIPLOMAT = 'THE_DIPLOMAT',
}

/** A black prompt card with one or more blanks to fill. */
export interface BlackCard {
  id: string;
  /** Contains blanks rendered as _______ (e.g. "I never thought _______ would be so delicious.") */
  text: string;
  /** Number of white cards the player must submit (usually 1, sometimes 2 or 3). */
  pickCount: number;
}

/** A white answer card (optionally a special Wild White Card). */
export interface WhiteCard {
  id: string;
  text: string;
  /** Present only for Wild Cards mixed into hands when WILD_CARDS mod is enabled. */
  wildType?: WildCardType;
}

/** Client-supplied instructions for resolving a Wild White Card upon submission. */
export interface WildCardOverride {
  cardId: string;
  /** Custom text filled in for a BLANK white card. */
  customText?: string;
  /** Target player ID whose submitted answer will be copied (for IMPERSONATE). */
  targetPlayerId?: string;
}

/** A power-up card held in a player's inventory (max 5). */
export interface PowerUpCard {
  id: string;
  type: PowerUpType;
  group: PowerUpGroup;
  name: string;
  description: string;
}

/**
 * Static definition of a power-up's metadata and presentation cues.
 * Used in the POWERUP_REGISTRY constant (see: shared/src/constants/powerups.ts).
 */
export interface PowerUpDefinition {
  type: PowerUpType;
  group: PowerUpGroup;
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
    | 'defense'
    | 'punishment'
    | 'constraint';
  /** Which game phase this power-up can be activated in. */
  /**
   * Who may answer it with NOPE! before it takes effect:
   * TARGETED (only the target, privately), PUBLIC (any other player), NONE (instant).
   */
  reaction: 'TARGETED' | 'PUBLIC' | 'NONE';
  timing:
    | 'BEFORE_VERDICT'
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

/** A round-wide Event Card drawn alongside the Black Card. */
export interface EventCard {
  id: string;
  type: EventCardType;
  name: string;
  description: string;
  emoji: string;
}

/** A visual Character / Role Card assigned to the Judge or a Player. */
export interface CharacterCard {
  id: string;
  type: CharacterCardType;
  roleTarget: 'JUDGE' | 'PLAYER';
  name: string;
  description: string;
  emoji: string;
  isSecret: boolean;
}

/** A player's card submission for a round. */
export interface Submission {
  submissionId: string;
  playerId: string;
  whiteCards: WhiteCard[];
  isDoubleDown: boolean;
  wildOverrides?: WildCardOverride[];
}

/**
 * Lightweight deck metadata for browsing and selection in the lobby.
 * Note: Card decks strictly contain ONLY Black Cards and White Cards.
 */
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

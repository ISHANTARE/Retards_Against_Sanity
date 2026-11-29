// =============================================================================
// powerups.ts — Complete power-up registry
//
// Every power-up in the game is defined here with its metadata, timing rules,
// and presentation cues. The game engine reads this registry to validate
// activation requests; the client reads it for UI rendering and SFX triggers.
//
// See: docs/GAME_DESIGN_DOCUMENT.md § 4.2
// =============================================================================

import { PowerUpType } from '../types/cards';
import type { PowerUpDefinition } from '../types/cards';

export const POWERUP_REGISTRY: Record<PowerUpType, PowerUpDefinition> = {
  [PowerUpType.EMP_JAMMER]: {
    type: PowerUpType.EMP_JAMMER,
    name: 'EMP Jammer',
    description: 'Disables all power-up usage lobby-wide for 2 consecutive rounds.',
    emoji: '⚡',
    category: 'disruption',
    timing: 'ROUND_INIT',
    animationCue: 'EMP_STATIC',
    audioCue: 'SFX_EMP_ZAP',
  },

  [PowerUpType.NOPE]: {
    type: PowerUpType.NOPE,
    name: 'NOPE!',
    description: "Cancels an opponent's activated power-up with a 5-second reaction window.",
    emoji: '🛑',
    category: 'counter',
    timing: 'INSTANT',
    animationCue: 'CARD_BURN',
    audioCue: 'SFX_VINE_BOOM',
  },

  [PowerUpType.HAND_KNOCKOUT]: {
    type: PowerUpType.HAND_KNOCKOUT,
    name: 'Hand Knockout',
    description: "Instantly discards 1 random card from every opponent's hand.",
    emoji: '👊',
    category: 'attack',
    timing: 'SUBMISSION',
    animationCue: 'HAND_KNOCKOUT_SHOCKWAVE',
    audioCue: 'SFX_KNOCKOUT_PUNCH',
  },

  [PowerUpType.REVERSE_CARD]: {
    type: PowerUpType.REVERSE_CARD,
    name: 'The Reverse Card',
    description: 'Forces the judge to award the win to their 2nd place pick.',
    emoji: '🔄',
    category: 'mutator',
    timing: 'POST_JUDGING',
    animationCue: 'REVERSE_REWIND',
    audioCue: 'SFX_REVERSE_TAPE',
  },

  [PowerUpType.STEAL_YOUR_ANSWER]: {
    type: PowerUpType.STEAL_YOUR_ANSWER,
    name: 'Steal Your Answer',
    description: "Steals an opponent's face-down submission. Victim gets a 5s challenge window.",
    emoji: '🧲',
    category: 'heist',
    timing: 'INTERCEPTION',
    animationCue: 'STEAL_HEIST',
    audioCue: 'SFX_STEAL_WHOOSH',
  },

  [PowerUpType.NUCLEAR_OPTION]: {
    type: PowerUpType.NUCLEAR_OPTION,
    name: 'The Nuclear Option',
    description: 'Incinerates all submitted cards, draws fresh hands, and restarts the round.',
    emoji: '☢️',
    category: 'reset',
    timing: 'INTERCEPTION',
    animationCue: 'NUCLEAR_MELTDOWN',
    audioCue: 'SFX_SIREN_MELTDOWN',
  },

  [PowerUpType.CARD_MULLIGAN]: {
    type: PowerUpType.CARD_MULLIGAN,
    name: 'Card Mulligan',
    description: 'Discards your entire white card hand and draws a fresh set for free.',
    emoji: '🃏',
    category: 'economy',
    timing: 'SUBMISSION',
    animationCue: 'MULLIGAN_SWEEP',
    audioCue: 'SFX_MULLIGAN_SWOOSH',
  },

  [PowerUpType.XRAY_SPECS]: {
    type: PowerUpType.XRAY_SPECS,
    name: 'X-Ray Specs',
    description: 'Reveals 2 random face-down submissions before the judge flips them.',
    emoji: '🔍',
    category: 'intel',
    timing: 'INTERCEPTION',
    animationCue: 'XRAY_SCAN',
    audioCue: 'SFX_XRAY_HUM',
  },

  [PowerUpType.DOUBLE_DOWN]: {
    type: PowerUpType.DOUBLE_DOWN,
    name: 'Double Down',
    description: 'Submit 2 answers. If neither wins, lose 1 point (requires > 0 points).',
    emoji: '🎰',
    category: 'gamble',
    timing: 'SUBMISSION',
    animationCue: 'DOUBLE_DOWN_GAMBLE',
    audioCue: 'SFX_COIN_FLIP',
  },

  [PowerUpType.TINFOIL_HAT]: {
    type: PowerUpType.TINFOIL_HAT,
    name: 'Tinfoil Hat',
    description: 'Grants immunity against Steals, Hand Knockouts, and EMPs for 3 rounds.',
    emoji: '🛡️',
    category: 'defense',
    timing: 'PASSIVE',
    animationCue: 'TINFOIL_SHIMMER',
    audioCue: 'SFX_TINFOIL_CRINKLE',
  },

  [PowerUpType.BLACK_MARKET_PASS]: {
    type: PowerUpType.BLACK_MARKET_PASS,
    name: 'Black Market Pass',
    description: 'Grants 1 free side-deck pull (2 cards) without deducting a point.',
    emoji: '🎫',
    category: 'economy',
    timing: 'ANY',
    animationCue: 'SIDE_DECK_DRAW',
    audioCue: 'SFX_CASH_REGISTER',
  },
};

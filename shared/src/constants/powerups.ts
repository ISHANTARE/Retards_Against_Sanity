// =============================================================================
// powerups.ts — Complete power-up registry
//
// Power-Ups are categorized into 3 functional groups:
//   - MODIFIER: Alters how answers are submitted or staked (Double Down, Rhyme Time)
//   - CHAOS: Disrupts opponents, resets state, counters, or peeks (Nuclear, Knockout...)
//   - PUNISHMENT: Inflicts penalties on losing or targeted players (Hand Shackle, Cone of Shame)
//
// Only active when GameMod.POWERUPS is enabled in the room.
// See: docs/GAME_DESIGN_DOCUMENT.md § 4.2
// =============================================================================

import { PowerUpType } from '../types/cards';
import type { PowerUpDefinition } from '../types/cards';

export const POWERUP_REGISTRY: Record<PowerUpType, PowerUpDefinition> = {
  // ── Modifier Power-Ups ───────────────────────────────────────────────────
  [PowerUpType.DOUBLE_DOWN]: {
    type: PowerUpType.DOUBLE_DOWN,
    group: 'MODIFIER',
    name: 'Double Down',
    description:
      'Grants +1 Double Down charge to submit 2 answers (if neither wins, lose 1 point).',
    emoji: '🎰',
    category: 'gamble',
    timing: 'SUBMISSION',
    animationCue: 'DOUBLE_DOWN_GAMBLE',
    audioCue: 'SFX_COIN_FLIP',
  },

  [PowerUpType.RHYME_TIME]: {
    type: PowerUpType.RHYME_TIME,
    group: 'MODIFIER',
    name: 'Rhyme Time',
    description: 'Forces all submissions this round to fit a rhyming comedic constraint.',
    emoji: '🎤',
    category: 'constraint',
    timing: 'SUBMISSION',
    animationCue: 'RHYME_TIME_ALERT',
    audioCue: 'SFX_AIRHORN',
  },

  // ── Chaos Power-Ups ──────────────────────────────────────────────────────
  [PowerUpType.EMP_JAMMER]: {
    type: PowerUpType.EMP_JAMMER,
    group: 'CHAOS',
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
    group: 'CHAOS',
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
    group: 'CHAOS',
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
    group: 'CHAOS',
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
    group: 'CHAOS',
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
    group: 'CHAOS',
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
    group: 'CHAOS',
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
    group: 'CHAOS',
    name: 'X-Ray Specs',
    description: 'Reveals 2 random face-down submissions before the judge flips them.',
    emoji: '🔍',
    category: 'intel',
    timing: 'INTERCEPTION',
    animationCue: 'XRAY_SCAN',
    audioCue: 'SFX_XRAY_HUM',
  },

  [PowerUpType.TINFOIL_HAT]: {
    type: PowerUpType.TINFOIL_HAT,
    group: 'CHAOS',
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
    group: 'CHAOS',
    name: 'Black Market Pass',
    description: 'Grants 1 free side-deck pull (2 cards) without deducting a point.',
    emoji: '🎫',
    category: 'economy',
    timing: 'ANY',
    animationCue: 'SIDE_DECK_DRAW',
    audioCue: 'SFX_CASH_REGISTER',
  },

  // ── Punishment Power-Ups ─────────────────────────────────────────────────
  [PowerUpType.HAND_SHACKLE]: {
    type: PowerUpType.HAND_SHACKLE,
    group: 'PUNISHMENT',
    name: 'Hand Shackle',
    description: "Punishes a target opponent by reducing their max hand size by 1 (min 3).",
    emoji: '⛓️',
    category: 'punishment',
    timing: 'ANY',
    animationCue: 'PUNISHMENT_STRIKE',
    audioCue: 'SFX_PUNISHMENT_BUZZ',
  },

  [PowerUpType.CONE_OF_SHAME]: {
    type: PowerUpType.CONE_OF_SHAME,
    group: 'PUNISHMENT',
    name: 'Cone of Shame',
    description: 'Humiliates a target opponent and deducts 1 point from their score (min 0).',
    emoji: '📣',
    category: 'punishment',
    timing: 'ANY',
    animationCue: 'PUNISHMENT_STRIKE',
    audioCue: 'SFX_CROWD_BOO',
  },
};

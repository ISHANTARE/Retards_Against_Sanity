// =============================================================================
// characters.ts — Visual Character / Role Card Registry
//
// Character Cards are NOT inventory cards — they are shown visually as cards
// that assign a role or personality to the Judge or a Player when the Judge
// is selected (e.g. Villain Mode personas, The Traitor, or Player perks).
// =============================================================================

import { CharacterCardType } from '../types/cards';

export interface CharacterCardDefinition {
  type: CharacterCardType;
  roleTarget: 'JUDGE' | 'PLAYER';
  name: string;
  description: string;
  emoji: string;
  isSecret: boolean;
}

export const CHARACTER_CARD_REGISTRY: Record<CharacterCardType, CharacterCardDefinition> = {
  // ── Judge Character Personas (Villain Mode / Character Cards) ──────────────
  [CharacterCardType.GORDON_RAMSAY]: {
    type: CharacterCardType.GORDON_RAMSAY,
    roleTarget: 'JUDGE',
    name: 'Chef Gordon',
    description: 'Judge aggressively roasts every mediocre card like it is raw risotto.',
    emoji: '👨‍🍳',
    isSecret: false,
  },
  [CharacterCardType.VICTORIAN_ARISTOCRAT]: {
    type: CharacterCardType.VICTORIAN_ARISTOCRAT,
    roleTarget: 'JUDGE',
    name: 'Victorian Aristocrat',
    description: 'Judge acts appalled by vulgarity and only rewards refined absurdity.',
    emoji: '🎩',
    isSecret: false,
  },
  [CharacterCardType.STRICT_HR]: {
    type: CharacterCardType.STRICT_HR,
    roleTarget: 'JUDGE',
    name: 'Strict HR Rep',
    description: 'Judge evaluates every answer as a workplace compliance violation.',
    emoji: '📋',
    isSecret: false,
  },
  [CharacterCardType.CONSPIRACY_THEORIST]: {
    type: CharacterCardType.CONSPIRACY_THEORIST,
    roleTarget: 'JUDGE',
    name: 'Conspiracy Theorist',
    description: 'Judge treats every answer as proof of a deep-state plot.',
    emoji: '🛸',
    isSecret: false,
  },

  // ── Player Character Roles ───────────────────────────────────────────────
  [CharacterCardType.THE_TRAITOR]: {
    type: CharacterCardType.THE_TRAITOR,
    roleTarget: 'PLAYER',
    name: 'The Traitor',
    description: 'Secret Saboteur: Earn a bonus point if the Judge crowns the worst answer.',
    emoji: '🕵️',
    isSecret: true,
  },
  [CharacterCardType.THE_HECKLER]: {
    type: CharacterCardType.THE_HECKLER,
    roleTarget: 'PLAYER',
    name: 'The Heckler',
    description: 'Your People’s Court veto vote counts as 2 votes this round.',
    emoji: '📣',
    isSecret: false,
  },
  [CharacterCardType.THE_GAMBLER]: {
    type: CharacterCardType.THE_GAMBLER,
    roleTarget: 'PLAYER',
    name: 'The Gambler',
    description: 'Starts the round with +1 temporary Double Down opportunity.',
    emoji: '🎲',
    isSecret: false,
  },
  [CharacterCardType.THE_DIPLOMAT]: {
    type: CharacterCardType.THE_DIPLOMAT,
    roleTarget: 'PLAYER',
    name: 'The Diplomat',
    description: 'Immune to Steals and Hand Knockouts during this round.',
    emoji: '🕊️',
    isSecret: false,
  },
};

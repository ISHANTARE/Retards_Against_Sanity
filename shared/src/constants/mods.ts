// =============================================================================
// mods.ts — Game mode / modifier registry
//
// Defines the metadata for every toggleable game mode.
// The lobby UI reads this registry to populate the mod-selection checkboxes.
//
// See: docs/GAME_DESIGN_DOCUMENT.md § 5
// =============================================================================

import { GameMod } from '../types/game';

/** Static metadata for a game mode / modifier. */
export interface GameModDefinition {
  mod: GameMod;
  name: string;
  description: string;
  emoji: string;
  /** Which game phases this mod hooks into. */
  affectedPhases: string[];
}

export const MOD_REGISTRY: Record<GameMod, GameModDefinition> = {
  [GameMod.DEFENSE_ATTORNEY]: {
    mod: GameMod.DEFENSE_ATTORNEY,
    name: 'The Defense Attorney',
    description:
      'Judge selects Top 2 finalists. They get time to defend their answer before the final verdict.',
    emoji: '⚖️',
    affectedPhases: ['DELIBERATION', 'VERDICT_AND_VETO'],
  },

  [GameMod.PEOPLES_COURT]: {
    mod: GameMod.PEOPLES_COURT,
    name: "The People's Court",
    description:
      "Non-judges can initiate a 66% majority veto to overturn the judge's decision.",
    emoji: '🏛️',
    affectedPhases: ['VERDICT_AND_VETO'],
  },

  [GameMod.THE_TRAITOR]: {
    mod: GameMod.THE_TRAITOR,
    name: 'The Traitor',
    description:
      'A randomly designated saboteur earns bonus points if the judge picks the worst answer.',
    emoji: '🕵️',
    affectedPhases: ['ROUND_INIT', 'SCORE_AND_DECAY'],
  },

  [GameMod.THE_AUCTION]: {
    mod: GameMod.THE_AUCTION,
    name: 'The Auction',
    description: 'Players can wager up to 2 points on their submission for double payoff or loss.',
    emoji: '💰',
    affectedPhases: ['INTERCEPTION', 'SCORE_AND_DECAY'],
  },

  [GameMod.SPEEDRUN]: {
    mod: GameMod.SPEEDRUN,
    name: 'Speedrun',
    description: '10-second submission window. Hesitation triggers an automatic random card drop.',
    emoji: '⏱️',
    affectedPhases: ['SUBMISSION'],
  },

  [GameMod.APOCALYPSE_MODE]: {
    mod: GameMod.APOCALYPSE_MODE,
    name: 'Apocalypse Mode',
    description: 'Every 5 rounds, a permanent escalating mutator is injected into the match.',
    emoji: '🌋',
    affectedPhases: ['ROUND_INIT'],
  },

  [GameMod.SURVIVAL_MODE]: {
    mod: GameMod.SURVIVAL_MODE,
    name: 'Survival Mode',
    description:
      'Failing to score for 3 consecutive rounds permanently reduces max hand size by 1.',
    emoji: '💀',
    affectedPhases: ['SCORE_AND_DECAY'],
  },

  [GameMod.PLOT_TWIST]: {
    mod: GameMod.PLOT_TWIST,
    name: 'Plot Twist',
    description:
      'Every 3 rounds, a mandatory comedic constraint is injected (literal interpretation, worst answer wins, etc.).',
    emoji: '🎭',
    affectedPhases: ['ROUND_INIT', 'SUBMISSION', 'DELIBERATION'],
  },
};

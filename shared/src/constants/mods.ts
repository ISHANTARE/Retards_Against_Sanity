// =============================================================================
// mods.ts — Game mode, spice modifier, and add-on card system registry
//
// Vanilla CAH has NO mods enabled (activeMods = []).
// Every entry here is an opt-in add-on categorized into 3 tiers:
//   - ADDON_CARD: Extra card systems (Power-Ups, Event Cards, Wild Cards, Characters)
//   - SPICE_MOD: Round-level modifiers onto standard CAH
//   - GAME_MODE: Session-level modes that overhaul match structure
//
// See: docs/GAME_DESIGN_DOCUMENT.md § 4 & § 5
// =============================================================================

import { GameMod } from '../types/game';
import type { ModTier } from '../types/game';

/** Static metadata for a toggleable add-on, spice mod, or game mode. */
export interface GameModDefinition {
  mod: GameMod;
  tier: ModTier;
  name: string;
  description: string;
  emoji: string;
  /** Which game phases this mod hooks into. */
  affectedPhases: string[];
  /** Shown as "coming later" and can't be switched on yet. */
  comingSoon?: boolean;
}

export const MOD_REGISTRY: Record<GameMod, GameModDefinition> = {
  // ── Tier 1: Add-On Card Systems ──────────────────────────────────────────
  [GameMod.POWERUPS]: {
    mod: GameMod.POWERUPS,
    tier: 'ADDON_CARD',
    name: 'Power-Up Cards',
    description:
      'Enables Modifier, Chaos, and Punishment power-up cards — dealt at start and pulled randomly from the deck.',
    emoji: '⚡',
    affectedPhases: ['ROUND_INIT', 'SUBMISSION', 'INTERCEPTION', 'VERDICT_AND_VETO', 'SCORE_AND_DECAY'],
  },

  [GameMod.EVENT_CARDS]: {
    mod: GameMod.EVENT_CARDS,
    tier: 'ADDON_CARD',
    name: 'Event Cards',
    description:
      'Draws a table-wide Event Card alongside the Black Card each round to twist the rules for everyone.',
    emoji: '🌪️',
    affectedPhases: ['ROUND_INIT', 'PROMPT_REVEAL', 'SCORE_AND_DECAY'],
  },

  [GameMod.WILD_CARDS]: {
    mod: GameMod.WILD_CARDS,
    tier: 'ADDON_CARD',
    name: 'Wild White Cards',
    description:
      'Mixes Blank Write-In and Impersonate (copy another player) cards into the White Card deck.',
    emoji: '🃏',
    affectedPhases: ['SUBMISSION', 'DELIBERATION'],
  },

  [GameMod.CHARACTER_CARDS]: {
    mod: GameMod.CHARACTER_CARDS,
    tier: 'ADDON_CARD',
    name: 'Character Cards',
    description:
      'Displays role cards upon judge selection that grant unique personas or perks to the Judge and players.',
    emoji: '🪪',
    affectedPhases: ['ROUND_INIT', 'PROMPT_REVEAL'],
  },

  // ── Tier 2: Spice Modifiers (Round-Level) ────────────────────────────────
  [GameMod.DEFENSE_ATTORNEY]: {
    mod: GameMod.DEFENSE_ATTORNEY,
    tier: 'SPICE_MOD',
    name: 'The Defense Attorney',
    description:
      'Judge selects Top 2 finalists. They get time to defend their answer before the final verdict.',
    emoji: '⚖️',
    affectedPhases: ['DELIBERATION', 'VERDICT_AND_VETO'],
  },

  [GameMod.PEOPLES_COURT]: {
    mod: GameMod.PEOPLES_COURT,
    tier: 'SPICE_MOD',
    name: "The People's Court",
    description:
      "Non-judges can initiate a 66% majority veto to overturn the judge's decision.",
    emoji: '🏛️',
    affectedPhases: ['VERDICT_AND_VETO'],
  },

  [GameMod.THE_TRAITOR]: {
    mod: GameMod.THE_TRAITOR,
    tier: 'SPICE_MOD',
    name: 'The Traitor',
    description:
      'One player is secretly the Traitor each round. Catch them by majority accusation (they lose a point) or they get away with it (+1).',
    emoji: '🕵️',
    affectedPhases: ['ROUND_INIT', 'SCORE_AND_DECAY'],
  },

  [GameMod.THE_AUCTION]: {
    mod: GameMod.THE_AUCTION,
    tier: 'SPICE_MOD',
    name: 'The Auction',
    description: 'Players can wager up to 2 points on their submission for double payoff or loss.',
    emoji: '💰',
    affectedPhases: ['INTERCEPTION', 'SCORE_AND_DECAY'],
  },

  [GameMod.THE_DOUBLE_DOWN]: {
    mod: GameMod.THE_DOUBLE_DOWN,
    tier: 'SPICE_MOD',
    name: 'The Double Down',
    description:
      'Every player starts with 1 Double Down chance; extra Double Down cards can be pulled if Power-Ups are on.',
    emoji: '🎰',
    affectedPhases: ['SUBMISSION', 'SCORE_AND_DECAY'],
  },

  [GameMod.SIDE_DECK]: {
    mod: GameMod.SIDE_DECK,
    tier: 'SPICE_MOD',
    name: 'The Side Deck',
    description:
      'Once per round, pull 2 extra white cards. The host decides whether each pull costs 1 point.',
    emoji: '🂠',
    affectedPhases: ['SUBMISSION'],
  },

  // ── Tier 3: Game Modes (Session-Level) ───────────────────────────────────
  [GameMod.APOCALYPSE_MODE]: {
    mod: GameMod.APOCALYPSE_MODE,
    tier: 'GAME_MODE',
    name: 'Apocalypse Mode',
    description: 'Every 5 rounds, a permanent escalating mutator is injected into the match.',
    emoji: '🌋',
    affectedPhases: ['ROUND_INIT'],
  },

  [GameMod.LAST_MAN_STANDING]: {
    mod: GameMod.LAST_MAN_STANDING,
    tier: 'GAME_MODE',
    name: 'Last Man Standing',
    description:
      "At the end of every round, the lowest-ranked player takes a strike. Three strikes and you're out.",
    emoji: '🎯',
    affectedPhases: ['VERDICT_AND_VETO', 'SCORE_AND_DECAY'],
  },

  [GameMod.VILLAIN_MODE]: {
    mod: GameMod.VILLAIN_MODE,
    tier: 'GAME_MODE',
    name: 'Villain Mode',
    description:
      'The judge is assigned a Villain Character personality and must judge according to that persona.',
    emoji: '😈',
    affectedPhases: ['ROUND_INIT', 'DELIBERATION'],
  },

  [GameMod.UNHINGED_DEBATE]: {
    mod: GameMod.UNHINGED_DEBATE,
    tier: 'GAME_MODE',
    name: 'Unhinged Debate',
    description:
      'After the judge picks, everyone else gets to argue against it. Then the judge keeps the winner or switches.',
    emoji: '🎙️',
    affectedPhases: ['DELIBERATION'],
  },

  [GameMod.SPEEDRUN]: {
    mod: GameMod.SPEEDRUN,
    tier: 'GAME_MODE',
    name: 'Speedrun',
    description: '10-second submission window. Hesitation triggers an automatic random card drop.',
    emoji: '⏱️',
    affectedPhases: ['SUBMISSION'],
  },

  [GameMod.BLACK_MARKET]: {
    mod: GameMod.BLACK_MARKET,
    tier: 'GAME_MODE',
    name: 'Black Market',
    description: 'Players can trade, auction, or negotiate white cards before submitting.',
    emoji: '🕶️',
    affectedPhases: ['SUBMISSION'],
    comingSoon: true,
  },

  [GameMod.SURVIVAL_MODE]: {
    mod: GameMod.SURVIVAL_MODE,
    tier: 'GAME_MODE',
    name: 'Survival Mode',
    description:
      'Winning gives a point, but failing to score for 3 consecutive rounds costs you 1 card from your hand.',
    emoji: '💀',
    affectedPhases: ['SCORE_AND_DECAY'],
  },

  [GameMod.THE_FINAL_BOSS]: {
    mod: GameMod.THE_FINAL_BOSS,
    tier: 'GAME_MODE',
    name: 'The Final Boss',
    description:
      'For the last rounds the leader judges every round, and the next three players each get a round where they choose the black card.',
    emoji: '👑',
    affectedPhases: ['ROUND_INIT', 'VERDICT_AND_VETO'],
  },

  [GameMod.PLOT_TWIST]: {
    mod: GameMod.PLOT_TWIST,
    tier: 'GAME_MODE',
    name: 'Plot Twist',
    description:
      'Every 3 rounds, a mandatory comedic constraint is injected (literal interpretation, worst answer wins, etc.).',
    emoji: '🎭',
    affectedPhases: ['ROUND_INIT', 'SUBMISSION', 'DELIBERATION'],
  },
};

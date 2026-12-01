// =============================================================================
// game.ts — Core game configuration defaults
//
// These values define the baseline rules for vanilla gameplay and are
// overridable via RoomSettings. Any gameplay-balancing tweak starts here.
// =============================================================================

export const GAME_DEFAULTS = {
  // ── Hand & Players ─────────────────────────────────────────────────────────

  /** Default number of white cards dealt per hand. */
  HAND_SIZE: 7,
  /** Minimum hand size allowed (under Survival / Punishment penalties). */
  MIN_HAND_SIZE: 3,
  /** Maximum players per room. */
  MAX_PLAYERS: 12,
  /** Minimum players to start a game. */
  MIN_PLAYERS: 3,

  // ── Power-Ups & Double Down ────────────────────────────────────────────────

  /** Maximum power-ups a player can hold at once. */
  MAX_POWERUPS: 5,
  /** Starting power-ups for a 10-round game (when POWERUPS mod is enabled). */
  POWERUPS_PER_10_ROUNDS: 1,
  /** Starting power-ups for a 15-round game (when POWERUPS mod is enabled). */
  POWERUPS_PER_15_ROUNDS: 2,
  /** Probability of pulling a randomized power-up from the communal deck per draw. */
  POWERUP_DRAW_PROBABILITY: 0.2,
  /** Default Double Down charges granted when THE_DOUBLE_DOWN mod is active. */
  DEFAULT_DOUBLE_DOWN_CHARGES: 1,
  /** Copies of each Wild Card type injected into white deck when WILD_CARDS is enabled. */
  WILD_CARD_COPIES_PER_TYPE: 3,
  /** Number of rounds EMP Jammer disables power-ups for. */
  EMP_DURATION_ROUNDS: 2,
  /** Number of rounds Tinfoil Hat grants immunity. */
  TINFOIL_HAT_DURATION_ROUNDS: 3,
  /** Seconds opponents have to react to a NOPE! counter. */
  NOPE_RESPONSE_WINDOW: 5,
  /** Seconds a victim has to challenge a Steal Your Answer. */
  STEAL_CHALLENGE_WINDOW: 5,

  // ── Timers ─────────────────────────────────────────────────────────────────

  /** Default submission timer in seconds. */
  DEFAULT_TURN_TIMER: 45,
  /** Default Defense Attorney objection timer in seconds. */
  DEFAULT_DEFENSE_TIMER: 60,
  /** People's Court veto window in seconds. */
  DEFAULT_VETO_TIMER: 10,
  /** Speedrun mod timer in seconds. */
  SPEEDRUN_TIMER: 10,

  // ── Economy ────────────────────────────────────────────────────────────────

  /** Number of cards drawn from the side deck per pull. */
  SIDE_DECK_DRAW_COUNT: 2,
  /** Point cost for a side deck draw. */
  SIDE_DECK_COST: 1,
  /** Maximum points a player can wager in The Auction. */
  AUCTION_MAX_WAGER: 2,

  // ── Mod Thresholds ─────────────────────────────────────────────────────────

  /** Fraction of non-judge players needed to veto (People's Court). */
  PEOPLES_COURT_THRESHOLD: 0.66,
  /** Consecutive losses before hand-size penalty in Survival Mode. */
  SURVIVAL_MODE_LOSS_STREAK: 3,
  /** Strikes before elimination in Last Man Standing mode. */
  LAST_MAN_STANDING_MAX_STRIKES: 3,
  /** Plot Twist triggers every N rounds. */
  PLOT_TWIST_INTERVAL: 3,
  /** Apocalypse Mode escalation every N rounds. */
  APOCALYPSE_INTERVAL: 5,

  // ── Networking ─────────────────────────────────────────────────────────────

  /** Minutes a reconnect token stays valid after disconnect. */
  RECONNECT_TOKEN_TTL_MINUTES: 15,
  /** Room code length (e.g. "MEME" = 4 characters). */
  ROOM_CODE_LENGTH: 4,
} as const;

/** Derives the number of starting power-ups from total rounds (when POWERUPS mod is enabled). */
export function getStartingPowerUpCount(totalRounds: number): number {
  if (totalRounds >= 15) return GAME_DEFAULTS.POWERUPS_PER_15_ROUNDS;
  if (totalRounds >= 10) return GAME_DEFAULTS.POWERUPS_PER_10_ROUNDS;
  return 0;
}

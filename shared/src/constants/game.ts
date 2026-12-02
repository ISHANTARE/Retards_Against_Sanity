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
  /** Starting power-ups for games of 5–10 rounds (when POWERUPS mod is enabled). */
  POWERUPS_SHORT_GAME: 1,
  /** Starting power-ups for games of 11+ rounds (when POWERUPS mod is enabled). */
  POWERUPS_LONG_GAME: 2,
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
  /** Seconds anyone eligible has to play NOPE! on a power-up (each NOPE! restarts it). */
  REACTION_WINDOW_SECONDS: 5,
  /** Rounds a Hand Shackle keeps the target's hand one card smaller. */
  HAND_SHACKLE_ROUNDS: 2,
  /** Rounds the Cone of Shame stays on (the round it's played, plus the next). */
  CONE_OF_SHAME_ROUNDS: 2,

  // ── Timers ─────────────────────────────────────────────────────────────────

  /** Default submission timer in seconds. */
  DEFAULT_TURN_TIMER: 45,
  /** Default Defense Attorney objection timer in seconds. */
  DEFAULT_DEFENSE_TIMER: 60,
  /** People's Court veto window in seconds. */
  DEFAULT_VETO_TIMER: 10,
  /** Speedrun mod timer in seconds. */
  SPEEDRUN_TIMER: 10,
  /** Seconds the judge has to pick a winner before one is picked at random. */
  DEFAULT_JUDGE_TIMER: 90,
  /** Seconds after cards are revealed before other players may force an AFK judge's hand. */
  JUDGE_AFK_GRACE: 30,
  /** Seconds the interception (power-up / wager) window stays open. */
  INTERCEPTION_WINDOW: 5,
  /** Seconds the round results stay on screen before the next round. */
  RESULTS_PAUSE_SECONDS: 6,
  /** With Power-Ups on: seconds after every verdict for a Reverse Card (no info leak). */
  OBJECTION_PAUSE_SECONDS: 5,
  /** Unhinged Debate: seconds to contest the judge's pick before the judge decides. */
  DEBATE_SECONDS: 45,
  /** The Final Boss: seconds a challenger has to choose the black card. */
  PROMPT_CHOICE_SECONDS: 20,
  /** The Final Boss: black cards offered to the challenger. */
  PROMPT_CHOICE_OPTIONS: 3,
  /** The Final Boss: how many challengers (next in the rankings) get a round each. */
  FINAL_BOSS_CHALLENGERS: 3,

  // ── Economy ────────────────────────────────────────────────────────────────

  /** Number of cards drawn from the side deck per pull. */
  SIDE_DECK_DRAW_COUNT: 2,
  /** Point cost for a side deck draw (only when the host turns point cost on). */
  SIDE_DECK_COST: 1,
  /** Side-deck pulls allowed per player per round. */
  SIDE_DECK_PULLS_PER_ROUND: 1,
  /**
   * Hard cap on white cards a player may hold at any moment, expressed as
   * extra room above the room's hand size (7 + 3 = 10 by default). Pulls that
   * would exceed it make the player choose which pulled cards to keep.
   */
  HAND_CAP_EXTRA: 3,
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

  /** Minutes a disconnected player keeps their seat mid-game (reconnect window). */
  RECONNECT_TOKEN_TTL_MINUTES: 15,
  /** Seconds a disconnected host keeps the host role before a random player takes over. */
  HOST_RECONNECT_GRACE_SECONDS: 30,
  /** Seconds a disconnected player keeps their seat in the lobby. */
  LOBBY_DISCONNECT_GRACE_SECONDS: 60,
  /** Seconds a room with nobody connected stays open (e.g. a host refreshing the page). */
  EMPTY_ROOM_GRACE_SECONDS: 120,
  /** Minutes a finished (GAME_OVER) room stays open for a "play again". */
  GAME_OVER_ROOM_TTL_MINUTES: 10,
  /** How often the server sweeps rooms for expired players and abandoned rooms. */
  ROOM_SWEEP_INTERVAL_SECONDS: 30,
  /** Room code length (e.g. "MEME" = 4 characters). */
  ROOM_CODE_LENGTH: 4,
  /** Maximum characters in one chat message (longer messages are truncated). */
  CHAT_MAX_LENGTH: 300,
  /** Minimum milliseconds between two chat messages from the same player. */
  CHAT_COOLDOWN_MS: 500,
  /** Maximum characters in a player name. */
  PLAYER_NAME_MAX_LENGTH: 24,
  /** Maximum characters typed onto a Blank Wild Card. */
  BLANK_CARD_MAX_LENGTH: 180,
} as const;

/**
 * Allowed ranges for host-configurable room settings. Enforced by the Zod
 * schemas in `schemas/` (rejects bad input) and again by the GameRoom
 * constructor (clamps, as defence in depth).
 */
export const SETTINGS_LIMITS = {
  maxRounds: { min: 1, max: 50, default: 10 },
  maxPlayers: { min: GAME_DEFAULTS.MIN_PLAYERS, max: GAME_DEFAULTS.MAX_PLAYERS },
  turnTimerSeconds: { min: 5, max: 300 },
  defenseTimerSeconds: { min: 5, max: 300 },
  handSize: { min: GAME_DEFAULTS.MIN_HAND_SIZE, max: 15 },
  selectedDeckIds: { max: 60 },
  password: { max: 64 },
  /** 0 = off. Otherwise the game ends once someone reaches this many points. */
  pointsToWin: { min: 0, max: 50 },
} as const;

/**
 * Starting power-ups per player (when POWERUPS mod is enabled).
 * Owner rule: under 5 rounds → 0, 5–10 rounds → 1, 11+ rounds → 2.
 */
export function getStartingPowerUpCount(totalRounds: number): number {
  if (totalRounds >= 11) return GAME_DEFAULTS.POWERUPS_LONG_GAME;
  if (totalRounds >= 5) return GAME_DEFAULTS.POWERUPS_SHORT_GAME;
  return 0;
}

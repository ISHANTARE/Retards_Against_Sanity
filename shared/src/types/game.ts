// =============================================================================
// game.ts — Core game state enums, phase definitions, and presentation cues
// =============================================================================

/**
 * The 7 authoritative phases of each round, plus lobby and game-over states.
 * The server transitions through these phases sequentially — no phase can be
 * skipped, and mods/power-ups hook into specific phases.
 *
 * See: docs/GAME_DESIGN_DOCUMENT.md § 3
 */
export enum GamePhase {
  /** Pre-game lobby: players joining, host configuring settings. */
  LOBBY = 'LOBBY',

  /** Phase 1: Judge rotates, black card drawn, passive triggers fire. */
  ROUND_INIT = 'ROUND_INIT',

  /** Phase 2: Black card displayed with animated slam. */
  PROMPT_REVEAL = 'PROMPT_REVEAL',

  /** The Final Boss: a challenger picks this round's black card from 3 options. */
  PROMPT_CHOICE = 'PROMPT_CHOICE',

  /** Phase 3: Players select white card(s) from hand. Timers run. */
  SUBMISSION = 'SUBMISSION',

  /** Phase 4: Cards locked face-down; offensive power-ups can trigger. */
  INTERCEPTION = 'INTERCEPTION',

  /** Phase 5: Judge reads cards; Defense Attorney objection window. */
  DELIBERATION = 'DELIBERATION',

  /** Unhinged Debate: players contest the judge's pick; the judge keeps or switches it. */
  DEBATE = 'DEBATE',

  /** Phase 6: Judge picks winner; Reverse Card / People's Court vetoes. */
  VERDICT_AND_VETO = 'VERDICT_AND_VETO',

  /** Phase 7: Points credited, wagers settled, hands replenished. */
  SCORE_AND_DECAY = 'SCORE_AND_DECAY',

  /** Short pause after scoring so everyone sees the winning card (Protocol v2). */
  ROUND_RESULTS = 'ROUND_RESULTS',

  /** Match is over; final scoreboard displayed. */
  GAME_OVER = 'GAME_OVER',
}

/**
 * Tier classification for every toggleable option in a room lobby.
 * - ADDON_CARD: Enables extra non-vanilla card systems (Power-Ups, Events, Wilds, Characters)
 * - SPICE_MOD: Round-level rule modifiers layered onto standard CAH
 * - GAME_MODE: Session-level game modes that reshape match structure
 */
export type ModTier = 'ADDON_CARD' | 'SPICE_MOD' | 'GAME_MODE';

/**
 * Toggleable game mods, add-on card systems, and alternate game modes.
 * Vanilla CAH has `activeMods = []`. Every extra mechanic is opt-in.
 *
 * See: docs/GAME_DESIGN_DOCUMENT.md § 4 & § 5
 */
export enum GameMod {
  // ── Add-On Card Systems ──────────────────────────────────────────────────
  POWERUPS = 'POWERUPS',
  EVENT_CARDS = 'EVENT_CARDS',
  WILD_CARDS = 'WILD_CARDS',
  CHARACTER_CARDS = 'CHARACTER_CARDS',

  // ── Spice Modifiers (Round-Level) ────────────────────────────────────────
  DEFENSE_ATTORNEY = 'DEFENSE_ATTORNEY',
  PEOPLES_COURT = 'PEOPLES_COURT',
  THE_TRAITOR = 'THE_TRAITOR',
  THE_AUCTION = 'THE_AUCTION',
  THE_DOUBLE_DOWN = 'THE_DOUBLE_DOWN',
  /** Pull 2 extra white cards once per round (point cost is a host setting). Not in vanilla. */
  SIDE_DECK = 'SIDE_DECK',

  // ── Game Modes (Session-Level) ───────────────────────────────────────────
  APOCALYPSE_MODE = 'APOCALYPSE_MODE',
  LAST_MAN_STANDING = 'LAST_MAN_STANDING',
  VILLAIN_MODE = 'VILLAIN_MODE',
  UNHINGED_DEBATE = 'UNHINGED_DEBATE',
  SPEEDRUN = 'SPEEDRUN',
  BLACK_MARKET = 'BLACK_MARKET',
  SURVIVAL_MODE = 'SURVIVAL_MODE',
  THE_FINAL_BOSS = 'THE_FINAL_BOSS',
  PLOT_TWIST = 'PLOT_TWIST',
}

/**
 * Comedic rule constraints injected every N rounds by the Plot Twist mod.
 */
export enum PlotTwistType {
  /** All answers must be interpreted literally. */
  LITERAL_INTERPRETATION = 'LITERAL_INTERPRETATION',
  /** Judge must pick the worst answer. */
  WORST_ANSWER_WINS = 'WORST_ANSWER_WINS',
  /** Answer must be defended like a Supreme Court case. */
  SUPREME_COURT_DEFENSE = 'SUPREME_COURT_DEFENSE',
  /** All submissions are anonymous — no player identity revealed to judge. */
  ANONYMOUS_SUBMISSIONS = 'ANONYMOUS_SUBMISSIONS',
}

// ─────────────────────────────────────────────────────────────────────────────
//  PRESENTATION CUES
//  Dispatched alongside game events so the client knows which
//  Framer Motion sequence / Howler.js sprite to trigger.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Animation cue identifiers. The client's animation engine maps these
 * to Framer Motion / CSS3D / Canvas sequences.
 */
export type AnimationCue =
  | 'CARD_SLAM'
  | 'CARD_BURN'
  | 'CARD_SHRED'
  | 'NUCLEAR_MELTDOWN'
  | 'STEAL_HEIST'
  | 'REVERSE_REWIND'
  | 'HAND_KNOCKOUT_SHOCKWAVE'
  | 'EMP_STATIC'
  | 'XRAY_SCAN'
  | 'GAVEL_SLAM'
  | 'VICTORY_STAMP'
  | 'CONFETTI_BURST'
  | 'TINFOIL_SHIMMER'
  | 'MULLIGAN_SWEEP'
  | 'DOUBLE_DOWN_GAMBLE'
  | 'AUCTION_BID'
  | 'SIDE_DECK_DRAW'
  | 'EVENT_CARD_FLIP'
  | 'CHARACTER_REVEAL'
  | 'WILD_IMPERSONATE'
  | 'PUNISHMENT_STRIKE'
  | 'RHYME_TIME_ALERT';

/**
 * Audio cue identifiers. The client's Howler.js sound engine maps these
 * to audio sprites / files.
 */
export type AudioCue =
  | 'SFX_CARD_SLIDE'
  | 'SFX_CARD_SLAM'
  | 'SFX_CARD_DRAW'
  | 'SFX_FLAME_IGNITE'
  | 'SFX_ASH_CRUMBLE'
  | 'SFX_SIREN_MELTDOWN'
  | 'SFX_STEAL_WHOOSH'
  | 'SFX_REVERSE_TAPE'
  | 'SFX_KNOCKOUT_PUNCH'
  | 'SFX_EMP_ZAP'
  | 'SFX_XRAY_HUM'
  | 'SFX_GAVEL_SLAM'
  | 'SFX_AIRHORN'
  | 'SFX_VINE_BOOM'
  | 'SFX_CASH_REGISTER'
  | 'SFX_COUNTDOWN_TICK'
  | 'SFX_VICTORY_FANFARE'
  | 'SFX_CROWD_CHEER'
  | 'SFX_CROWD_BOO'
  | 'SFX_TINFOIL_CRINKLE'
  | 'SFX_MULLIGAN_SWOOSH'
  | 'SFX_COIN_FLIP'
  | 'SFX_EVENT_FANFARE'
  | 'SFX_CHARACTER_STING'
  | 'SFX_IMPERSONATE'
  | 'SFX_PUNISHMENT_BUZZ'
  | 'SFX_EMBARRASSED';

/** AFK judge resolution actions. */
export type AfkAction = 'ASSIGN_RANDOM' | 'WAIT_FOR_JUDGE';

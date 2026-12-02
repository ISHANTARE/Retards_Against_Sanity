// =============================================================================
// GameRoom.ts — Authoritative Game State Machine
//
// Holds ALL mutable game state for a single room/match. Exposes pure methods
// that advance the state and return arrays of "GameEvent" objects describing
// what the Socket.io layer should emit to whom.
//
// DESIGN PRINCIPLES:
//   1. VANILLA BY DEFAULT — When `settings.activeMods` is empty, the engine
//      runs 100% pure Cards Against Humanity (Black + White cards ONLY).
//   2. MODULAR ADD-ONS — Power-ups, Event Cards, Wild Cards, Character Cards,
//      Spice Mods, and Game Modes only activate when explicitly enabled.
//   3. ZERO I/O — no Socket.io, no Prisma, no timers inside this class.
//
// See: docs/GAME_DESIGN_DOCUMENT.md § 3, § 4, § 5
// =============================================================================

import { randomInt } from 'node:crypto';
import {
  GamePhase,
  GameMod,
  PlotTwistType,
  PlayerStatus,
  PowerUpType,
  EventCardType,
  CharacterCardType,
  RoomVisibility,
  GAME_DEFAULTS,
  SETTINGS_LIMITS,
  getStartingPowerUpCount,
  POWERUP_REGISTRY,
  MOD_REGISTRY,
} from '@ras/shared';
import type {
  Player,
  BlackCard,
  WhiteCard,
  PowerUpCard,
  EventCard,
  CharacterCard,
  WildCardOverride,
  Submission,
  RoomSettings,
  RoomInfo,
  RoundStartPayload,
  HandUpdatePayload,
  SubmissionReceivedPayload,
  CardsRevealedPayload,
  RoundEndPayload,
  GameOverPayload,
  PowerUpTriggeredPayload,
  PowerUpLimitExceededPayload,
  XRayRevealPayload,
  WhiteCardChoice,
  GameStateSnapshot,
  PlayerLeftPayload,
  HostChangedPayload,
  PlayerReconnectedPayload,
  ReactionView,
  TableSnapshot,
} from '@ras/shared';
import {
  CardPool,
  uid,
  secureToken,
  drawRandomPowerUp,
  drawRandomEventCard,
  drawRandomCharacterCard,
  createCharacterCard,
  shuffle,
} from './CardPool';

// ─── GameEvent: What to emit ─────────────────────────────────────────────────

/**
 * An instruction for the Socket.io layer describing what to emit.
 * `target` is either a playerId, 'all' (broadcast), or 'all-except:<id>'.
 */
export interface GameEvent {
  target: string;
  event: string;
  payload: unknown;
}

// ─── Reaction windows (NOPE!) ────────────────────────────────────────────────

/**
 * A power-up waiting out its NOPE! window (owner rulings D4/D8). TARGETED
 * cards are seen only by their target (and the player); PUBLIC cards by all.
 * Each NOPE! restarts the window; an odd number of NOPE!s cancels the card.
 */
export interface PendingReaction {
  id: string;
  card: PowerUpCard;
  playerId: string;
  targetPlayerId?: string;
  kind: 'TARGETED' | 'PUBLIC';
  nopes: Array<{ playerId: string; cardId: string }>;
  endsAt: number;
}

// ─── Internal Player State ───────────────────────────────────────────────────

/**
 * Full server-side player state, including secret hand data.
 * The public `Player` interface is derived from this.
 */
export interface InternalPlayer {
  id: string;
  socketId: string;
  name: string;
  avatarId: string;
  score: number;
  status: PlayerStatus;
  isHost: boolean;
  isJudge: boolean;

  // Hand (secret — never broadcast)
  hand: WhiteCard[];
  powerUps: PowerUpCard[];
  doubleDownCharges: number;
  gamblerBonusThisRound: boolean;
  /** A 6th power-up waiting for the player to keep it (burning a slot) or burn it. */
  pendingPowerUpOverflow: PowerUpCard | null;
  /** Pulled white cards that don't all fit under the hand cap, waiting for a choice. */
  pendingWhiteChoice: WhiteCardChoice | null;
  /** Side-deck pulls used this round (SIDE_DECK mod). */
  sideDeckPullsThisRound: number;

  // Per-player tracking
  consecutiveLosses: number;
  winStreak: number;
  handSize: number;
  strikes: number;
  isEliminated: boolean;

  // Character / Role assignment
  activeCharacterCard: CharacterCard | null;

  // Passive effect tracking
  tinfoilHatRoundsLeft: number;
  /** Hand Shackle (D6): the last round with one card fewer in hand (0 = none). */
  handShackleUntilRound: number;
  /** Cone of Shame: rounds left wearing the cone (D7). */
  coneRoundsLeft: number;

  // Reconnection
  sessionToken: string;
  /** When the player's connection dropped (ms epoch); null while connected. */
  disconnectedAt: number | null;
  /** True once the player chose to leave (or was kicked): their seat can't be reclaimed. */
  hasLeft: boolean;
}

// ─── Room Configuration ──────────────────────────────────────────────────────

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // No I/O/0/1 for readability
  let code = '';
  for (let i = 0; i < GAME_DEFAULTS.ROOM_CODE_LENGTH; i++) {
    code += chars.charAt(randomInt(chars.length));
  }
  return code;
}

function defaultSettings(): RoomSettings {
  return {
    maxRounds: SETTINGS_LIMITS.maxRounds.default,
    maxPlayers: GAME_DEFAULTS.MAX_PLAYERS,
    turnTimerSeconds: GAME_DEFAULTS.DEFAULT_TURN_TIMER,
    defenseTimerSeconds: GAME_DEFAULTS.DEFAULT_DEFENSE_TIMER,
    handSize: GAME_DEFAULTS.HAND_SIZE,
    activeMods: [], // Strictly Vanilla CAH by default!
    enabledPowerUpGroups: ['MODIFIER', 'CHAOS', 'PUNISHMENT'],
    selectedDeckIds: [],
    visibility: RoomVisibility.PUBLIC,
    password: undefined,
    sideDeckCostsPoint: true,
  };
}

/**
 * Coerces a numeric setting into [min, max]. Non-finite values (NaN, Infinity,
 * strings) fall back to the default, so one bad field can't break a room.
 */
function clampSetting(
  value: unknown,
  limits: { min: number; max: number },
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(limits.max, Math.max(limits.min, Math.floor(value)));
}

const KNOWN_MODS = new Set<string>(Object.values(GameMod));

/** Bounds-checks every numeric setting and filters mods (defence in depth). */
function normalizeSettings(merged: RoomSettings): RoomSettings {
  const defaults = defaultSettings();
  return {
    ...merged,
    password: merged.password || undefined,
    // Unknown mods and shelved ("coming later") mods are dropped.
    activeMods: [...new Set(merged.activeMods ?? [])].filter(
      (m) => KNOWN_MODS.has(m) && !MOD_REGISTRY[m as GameMod].comingSoon,
    ),
    pointsToWin: clampSetting(merged.pointsToWin ?? 0, SETTINGS_LIMITS.pointsToWin, 0),
    maxRounds: clampSetting(merged.maxRounds, SETTINGS_LIMITS.maxRounds, defaults.maxRounds),
    maxPlayers: clampSetting(merged.maxPlayers, SETTINGS_LIMITS.maxPlayers, defaults.maxPlayers),
    handSize: clampSetting(merged.handSize, SETTINGS_LIMITS.handSize, defaults.handSize),
    turnTimerSeconds: clampSetting(
      merged.turnTimerSeconds,
      SETTINGS_LIMITS.turnTimerSeconds,
      defaults.turnTimerSeconds,
    ),
    defenseTimerSeconds: clampSetting(
      merged.defenseTimerSeconds,
      SETTINGS_LIMITS.defenseTimerSeconds,
      defaults.defenseTimerSeconds,
    ),
  };
}

// =============================================================================
// GameRoom Class
// =============================================================================

export class GameRoom {
  // ── Identity ─────────────────────────────────────────────────────────────
  readonly roomCode: string;
  settings: RoomSettings;

  // ── Players ──────────────────────────────────────────────────────────────
  players: Map<string, InternalPlayer> = new Map();

  // ── Game Phase State ─────────────────────────────────────────────────────
  phase: GamePhase = GamePhase.LOBBY;
  currentRound: number = 0;

  // ── Round State ──────────────────────────────────────────────────────────
  currentBlackCard: BlackCard | null = null;
  currentJudgeId: string | null = null;
  submissions: Map<string, Submission> = new Map(); // playerId → Submission (first/only answer)
  /** Double Down: each doubling player's second answer (playerId → Submission). */
  secondAnswers: Map<string, Submission> = new Map();
  activePlotTwist: PlotTwistType | null = null;
  activeEventCard: EventCard | null = null;
  judgeCharacterCard: CharacterCard | null = null;
  rhymeTimeActive: boolean = false;

  // ── Judge rotation index (cycles through player order) ─────────────────
  private judgeIndex: number = -1;
  private playerOrder: string[] = []; // Ordered player IDs for judge rotation

  // ── Power-up global state ────────────────────────────────────────────────
  empRoundsRemaining: number = 0; // Global EMP lockout counter

  // ── Card pool ────────────────────────────────────────────────────────────
  readonly cardPool: CardPool = new CardPool();

  // ── Verdict state (for Reverse Card + People's Court + LMS) ──────────────
  private judgeFirstPickId: string | null = null;
  private judgeSecondPickId: string | null = null;
  // ── M4 mod state ───────────────────────────────────────────────────────
  /** A power-up waiting out its NOPE! window (one at a time). */
  pendingReaction: PendingReaction | null = null;
  /** The Traitor: accuser → accused, this round. */
  private accusations: Map<string, string> = new Map();
  /** When each player submitted this round (Last Man Standing tie-break). */
  private submittedAt: Map<string, number> = new Map();
  private submissionCounter = 0;
  /** The Final Boss: black cards offered to the challenger, and who chooses. */
  private promptOptions: BlackCard[] | null = null;
  private promptChooserId: string | null = null;
  /** The Final Boss: fixed once the boss rounds begin. */
  private finalBoss: { bossId: string; challengerIds: string[]; startRound: number } | null = null;
  /** Unhinged Debate: the judge's contested pick, and whether the debate happened. */
  private debateSubmissionId: string | null = null;
  private debated = false;
  private reverseCardActive: boolean = false;

  // ── Defense Attorney state ───────────────────────────────────────────────
  private defenseFinalistIds: [string, string] | null = null;

  // ── AFK judge tracking ───────────────────────────────────────────────────
  /** When the cards were revealed this round (ms epoch), for the AFK grace period. */
  private deliberationStartedAt: number | null = null;

  // ── Protocol v2 state ────────────────────────────────────────────────────
  /** When the current phase's timer fires (ms epoch). Set by the socket layer. */
  phaseEndsAt: number | null = null;
  /** Submission IDs in the order they were revealed to the judge. */
  private revealOrder: string[] = [];
  /** Open People's Court veto window, if any. */
  private vetoWindow: { initialWinnerId: string; requiredVotes: number } | null = null;
  /** The last round's result, shown during ROUND_RESULTS. */
  lastRoundResult: RoundEndPayload | null = null;
  /** The final scoreboard, shown during GAME_OVER. */
  finalScores: GameOverPayload | null = null;
  /** When the game ended (ms epoch), for closing finished rooms. */
  gameOverAt: number | null = null;
  /** Since when nobody has been connected (ms epoch), for closing abandoned rooms. */
  emptySince: number | null = null;
  /** The mods the host chose (Apocalypse Mode adds more during play). */
  private baseActiveMods: GameMod[] = [];
  /** The cards loaded for this room, kept so "play again" can reshuffle them. */
  private loadedCards: {
    black: Array<{ id: string; text: string; pickCount: number }>;
    white: Array<{ id: string; text: string; wildType?: WhiteCard['wildType'] }>;
  } | null = null;

  // ── People's Court state ─────────────────────────────────────────────────
  private vetoVotes: Map<string, boolean> = new Map();

  // ── Auction wagers ───────────────────────────────────────────────────────
  private auctionWagers: Map<string, number> = new Map(); // playerId → wager

  // ── Traitor ──────────────────────────────────────────────────────────────
  private traitorId: string | null = null;

  // ── Match history (for post-game persistence) ────────────────────────────
  roundHistory: Array<{
    round: number;
    blackCard: BlackCard;
    winnerId: string;
    winnerName: string;
  }> = [];

  // ═══════════════════════════════════════════════════════════════════════════
  // CONSTRUCTOR
  // ═══════════════════════════════════════════════════════════════════════════

  constructor(settingsOverride?: Partial<RoomSettings>) {
    this.roomCode = generateRoomCode();
    // Socket input is already validated by Zod; this is defence in depth for
    // any other caller (tests, future admin tools).
    this.settings = normalizeSettings({ ...defaultSettings(), ...settingsOverride });
    this.baseActiveMods = [...this.settings.activeMods];
  }

  /** Settings safe to send to clients: the room password is never included. */
  publicSettings(): RoomSettings {
    const { password: _password, ...rest } = this.settings;
    return rest;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PLAYER MANAGEMENT
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Adds a player to the room. Returns events to emit.
   * First player becomes host automatically.
   */
  addPlayer(
    socketId: string,
    name: string,
    avatarId: string,
  ): { player: InternalPlayer; events: GameEvent[] } {
    const id = uid('p');
    const isHost = this.players.size === 0;
    const sessionToken = secureToken();

    const player: InternalPlayer = {
      id,
      socketId,
      name,
      avatarId,
      score: 0,
      status: PlayerStatus.CONNECTED,
      isHost,
      isJudge: false,
      hand: [],
      powerUps: [],
      doubleDownCharges: 0,
      gamblerBonusThisRound: false,
      pendingPowerUpOverflow: null,
      pendingWhiteChoice: null,
      sideDeckPullsThisRound: 0,
      consecutiveLosses: 0,
      winStreak: 0,
      handSize: this.settings.handSize,
      strikes: 0,
      isEliminated: false,
      activeCharacterCard: null,
      tinfoilHatRoundsLeft: 0,
      handShackleUntilRound: 0,
      coneRoundsLeft: 0,
      sessionToken,
      disconnectedAt: null,
      hasLeft: false,
    };

    this.players.set(id, player);

    const events: GameEvent[] = [];

    events.push({
      target: id,
      event: 'ROOM_JOINED',
      payload: {
        playerId: id,
        sessionToken,
        isHost,
        roomSettings: this.publicSettings(),
        gameState: this.phase,
        players: this.getPublicPlayerList(),
      },
    });

    events.push({
      target: `all-except:${id}`,
      event: 'PLAYER_JOINED',
      payload: { player: this.toPublicPlayer(player) },
    });

    return { player, events };
  }

  /**
   * Handles a player disconnecting mid-lobby or mid-game:
   * - Reassigns host if needed.
   * - If in SUBMISSION and all remaining active non-judges submitted, advances to INTERCEPTION.
   * - A judge who drops keeps the role (they've nothing to do until judging, and
   *   a refresh or a phone switching apps shouldn't cost them it). If they're
   *   still gone when judging starts, anyone can pick a random winner at once
   *   (canForceJudgeAfk). A judge who leaves or is kicked hands it on now.
   */
  disconnectPlayer(
    playerId: string,
    reason: PlayerLeftPayload['reason'] = 'disconnected',
  ): GameEvent[] {
    const player = this.players.get(playerId);
    if (!player) return [];

    player.status = PlayerStatus.DISCONNECTED;
    player.disconnectedAt = Date.now();

    const events: GameEvent[] = [];

    // Owner rule: a disconnected host keeps the role for
    // HOST_RECONNECT_GRACE_SECONDS. If they don't come back in time,
    // transferHostIfAbsent() hands it to a random connected player. A host who
    // leaves on purpose hands over at once (see leavePlayer).
    events.push({
      target: 'all',
      event: 'PLAYER_LEFT',
      payload: { playerId, reason } satisfies PlayerLeftPayload,
    });

    if (this.phase === GamePhase.SUBMISSION) {
      const remainingParticipating = this.getParticipatingPlayers();
      if (remainingParticipating.length < 2) {
        events.push(...this.endGame());
        return events;
      }

      // The judge left for good during SUBMISSION: pass the role on.
      if (playerId === this.currentJudgeId && player.hasLeft) {
        player.isJudge = false;
        const candidate =
          remainingParticipating.find((p) => !this.submissions.has(p.id)) ??
          remainingParticipating[0];
        if (candidate) {
          this.currentJudgeId = candidate.id;
          candidate.isJudge = true;
          // If candidate had already submitted, return their cards so they judge fairly
          this.withdrawSubmission(candidate);
          // Villain Mode: the secret persona moves to the new judge.
          if (this.hasMod(GameMod.VILLAIN_MODE) && this.judgeCharacterCard) {
            player.activeCharacterCard = null;
            candidate.activeCharacterCard = { ...this.judgeCharacterCard, isSecret: true };
          }
          events.push({
            target: candidate.id,
            event: 'HAND_UPDATE',
            payload: this.buildHandUpdate(candidate),
          });
          if (this.currentBlackCard) {
            events.push({
              target: 'all',
              event: 'ROUND_START',
              payload: this.buildRoundStartPayload(),
            });
          }
        }
      }

      const expectedSubmissions = this.getParticipatingPlayers().filter(
        (p) => p.id !== this.currentJudgeId,
      ).length;
      if (expectedSubmissions > 0 && this.submissions.size >= expectedSubmissions) {
        events.push(...this.advanceToInterception());
      }
    }

    return events;
  }

  /**
   * Reconnects a returning player via sessionToken.
   * Mid-game returnees spectate the current round and rejoin interactive play next round.
   */
  reconnectPlayer(
    socketId: string,
    reconnectToken: string,
  ): { player: InternalPlayer; events: GameEvent[]; previousSocketId: string } | null {
    const player = Array.from(this.players.values()).find(
      (p) => p.sessionToken === reconnectToken,
    );
    if (!player || player.hasLeft) return null;

    const previousSocketId = player.socketId;
    player.disconnectedAt = null;
    player.socketId = socketId;

    const events: GameEvent[] = [];

    // Owner rule: back while cards are still being chosen → play this round.
    // Back after that → watch until next round (a card you'd already played
    // still counts, because submissions are never removed on disconnect).
    // The judge always comes back as the judge: there's no card to miss.
    const canPlayNow =
      this.phase === GamePhase.LOBBY ||
      player.id === this.currentJudgeId ||
      ((this.phase === GamePhase.SUBMISSION || this.phase === GamePhase.PROMPT_CHOICE) &&
        !player.isEliminated);
    player.status = canPlayNow ? PlayerStatus.CONNECTED : PlayerStatus.SPECTATING;

    // Only claim the host role if nobody holds it at all (the host's own
    // grace period is respected; see transferHostIfAbsent).
    if (!Array.from(this.players.values()).some((p) => p.isHost)) {
      player.isHost = true;
    }

    events.push({
      target: player.id,
      event: 'ROOM_JOINED',
      payload: {
        playerId: player.id,
        sessionToken: player.sessionToken,
        isHost: player.isHost,
        roomSettings: this.publicSettings(),
        gameState: this.phase,
        players: this.getPublicPlayerList(),
      },
    });

    if (this.phase !== GamePhase.LOBBY && this.phase !== GamePhase.GAME_OVER) {
      events.push({
        target: player.id,
        event: 'HAND_UPDATE',
        payload: this.buildHandUpdate(player),
      });

      if (this.currentBlackCard) {
        events.push({
          target: player.id,
          event: 'ROUND_START',
          payload: this.buildRoundStartPayload(),
        });
      }

      events.push({
        target: 'all',
        event: 'PLAYER_RECONNECTED',
        payload: {
          playerId: player.id,
          playerName: player.name,
          status: canPlayNow ? 'PLAYING' : 'SPECTATING_UNTIL_NEXT_ROUND',
        } satisfies PlayerReconnectedPayload,
      });
    } else {
      events.push({
        target: `all-except:${player.id}`,
        event: 'PLAYER_JOINED',
        payload: { player: this.toPublicPlayer(player) },
      });
    }

    return { player, events, previousSocketId };
  }

  /**
   * Removes a player from the room. Returns events to emit.
   */
  removePlayer(playerId: string, reason: PlayerLeftPayload['reason'] = 'left'): GameEvent[] {
    const player = this.players.get(playerId);
    if (!player) return [];

    this.players.delete(playerId);
    this.playerOrder = this.playerOrder.filter((id) => id !== playerId);

    const events: GameEvent[] = [];
    let newHostId: string | undefined;

    if (player.isHost && this.players.size > 0) {
      const nextHost = this.pickRandomHost(player.id) ?? this.players.values().next().value!;
      nextHost.isHost = true;
      newHostId = nextHost.id;
    }

    events.push({
      target: 'all',
      event: 'PLAYER_LEFT',
      payload: { playerId, reason, newHostId } satisfies PlayerLeftPayload,
    });

    return events;
  }

  /**
   * A player leaves (or is kicked). In the lobby they're removed outright.
   * Mid-game their seat is closed: they count as disconnected, their score
   * stays on the board, and their reconnect token stops working.
   */
  leavePlayer(playerId: string, reason: 'left' | 'kicked'): GameEvent[] {
    const player = this.players.get(playerId);
    if (!player) return [];
    if (this.phase === GamePhase.LOBBY) return this.removePlayer(playerId, reason);

    player.hasLeft = true;
    player.sessionToken = secureToken(); // the old token can never reclaim the seat
    const events = this.disconnectPlayer(playerId, reason);
    if (player.isHost) events.push(...this.handHostTo(this.pickRandomHost(player.id)));
    return events;
  }

  /** A random connected player (other than `excludeId`) to take over as host. */
  private pickRandomHost(excludeId: string): InternalPlayer | null {
    const candidates = Array.from(this.players.values()).filter(
      (p) => p.id !== excludeId && p.status !== PlayerStatus.DISCONNECTED && !p.hasLeft,
    );
    if (candidates.length === 0) return null;
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  /** Moves the host role to `next` and announces it. */
  private handHostTo(next: InternalPlayer | null): GameEvent[] {
    if (!next) return [];
    const previous = Array.from(this.players.values()).find((p) => p.isHost) ?? null;
    if (previous?.id === next.id) return [];
    for (const p of this.players.values()) p.isHost = false;
    next.isHost = true;
    return [
      {
        target: 'all',
        event: 'HOST_CHANGED',
        payload: { previousHostId: previous?.id ?? null, newHostId: next.id } satisfies HostChangedPayload,
      },
    ];
  }

  /**
   * Owner rule: if the host has been disconnected for longer than
   * HOST_RECONNECT_GRACE_SECONDS (30 s), a random connected player becomes
   * host. Called by the socket layer's grace timer and by the room sweep.
   */
  transferHostIfAbsent(now: number = Date.now()): GameEvent[] {
    const host = Array.from(this.players.values()).find((p) => p.isHost);
    if (!host || host.status !== PlayerStatus.DISCONNECTED || host.disconnectedAt === null) {
      return [];
    }
    if (now - host.disconnectedAt < GAME_DEFAULTS.HOST_RECONNECT_GRACE_SECONDS * 1000) return [];
    return this.handHostTo(this.pickRandomHost(host.id));
  }

  /**
   * Removes players whose connection has been gone too long: 60 s in the
   * lobby, 15 min mid-game. Finished games keep everyone on the scoreboard.
   */
  purgeDisconnected(now: number = Date.now()): GameEvent[] {
    if (this.phase === GamePhase.GAME_OVER) return [];
    const graceMs =
      this.phase === GamePhase.LOBBY
        ? GAME_DEFAULTS.LOBBY_DISCONNECT_GRACE_SECONDS * 1000
        : GAME_DEFAULTS.RECONNECT_TOKEN_TTL_MINUTES * 60_000;

    const events: GameEvent[] = [];
    for (const p of Array.from(this.players.values())) {
      if (p.status !== PlayerStatus.DISCONNECTED || p.disconnectedAt === null) continue;
      if (now - p.disconnectedAt >= graceMs) {
        events.push(...this.removePlayer(p.id, 'disconnected'));
      }
    }
    return events;
  }

  /**
   * Host changes settings in the lobby. Values are normalised like at room
   * creation. `decksChanged` tells the caller to reload the room's cards.
   */
  updateSettings(partial: Partial<RoomSettings>): {
    ok: boolean;
    error?: string;
    decksChanged: boolean;
  } {
    if (this.phase !== GamePhase.LOBBY) {
      return { ok: false, error: 'Settings can only be changed in the lobby.', decksChanged: false };
    }
    if (partial.maxPlayers !== undefined && partial.maxPlayers < this.players.size) {
      return {
        ok: false,
        error: `There are already ${this.players.size} players in the room.`,
        decksChanged: false,
      };
    }

    const oldDecks = JSON.stringify(this.settings.selectedDeckIds);
    this.settings = normalizeSettings({ ...this.settings, ...partial });
    this.baseActiveMods = [...this.settings.activeMods];
    for (const p of this.players.values()) p.handSize = this.settings.handSize;

    return { ok: true, decksChanged: JSON.stringify(this.settings.selectedDeckIds) !== oldDecks };
  }

  /**
   * "Play again": back to the lobby with everyone still connected. Scores,
   * hands, power-ups and the card pool are reset; Apocalypse additions are
   * dropped so the host's original mods apply again.
   */
  resetForNewGame(): GameEvent[] {
    if (this.phase !== GamePhase.GAME_OVER) return [];

    const events: GameEvent[] = [];
    for (const p of Array.from(this.players.values())) {
      if (p.status === PlayerStatus.DISCONNECTED) {
        events.push(...this.removePlayer(p.id, 'disconnected'));
      }
    }

    for (const p of this.players.values()) {
      Object.assign(p, {
        score: 0,
        status: PlayerStatus.CONNECTED,
        isJudge: false,
        hand: [],
        powerUps: [],
        doubleDownCharges: 0,
        gamblerBonusThisRound: false,
        pendingPowerUpOverflow: null,
        pendingWhiteChoice: null,
        sideDeckPullsThisRound: 0,
        consecutiveLosses: 0,
        winStreak: 0,
        handSize: this.settings.handSize,
        strikes: 0,
        isEliminated: false,
        activeCharacterCard: null,
        tinfoilHatRoundsLeft: 0,
        handShackleUntilRound: 0,
        coneRoundsLeft: 0,
      } satisfies Partial<InternalPlayer>);
    }
    if (this.players.size > 0 && ![...this.players.values()].some((p) => p.isHost)) {
      this.players.values().next().value!.isHost = true;
    }

    this.settings.activeMods = [...this.baseActiveMods];
    this.phase = GamePhase.LOBBY;
    this.currentRound = 0;
    this.judgeIndex = -1;
    this.playerOrder = [];
    this.currentJudgeId = null;
    this.currentBlackCard = null;
    this.submissions.clear();
    this.secondAnswers.clear();
    this.activePlotTwist = null;
    this.activeEventCard = null;
    this.judgeCharacterCard = null;
    this.empRoundsRemaining = 0;
    this.roundHistory = [];
    this.finalBoss = null;
    this.pendingReaction = null;
    this.revealOrder = [];
    this.vetoWindow = null;
    this.lastRoundResult = null;
    this.finalScores = null;
    this.gameOverAt = null;
    this.phaseEndsAt = null;
    if (this.loadedCards) {
      this.cardPool.init(this.loadedCards.black, this.loadedCards.white);
    }
    return events;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // GAME LIFECYCLE
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Initialises the card pool from database-loaded Black/White deck data.
   * Must be called before startGame().
   */
  loadCards(
    blackCards: Array<{ id: string; text: string; pickCount: number }>,
    whiteCards: Array<{ id: string; text: string; wildType?: WhiteCard['wildType'] }>,
  ): void {
    this.loadedCards = { black: [...blackCards], white: [...whiteCards] };
    this.cardPool.init(blackCards, whiteCards);
  }

  /**
   * Starts the game. Transitions from LOBBY → first round.
   * Strictly Vanilla unless specific mods are enabled in `settings.activeMods`.
   */
  startGame(): GameEvent[] {
    if (this.phase !== GamePhase.LOBBY) return [];
    if (this.players.size < GAME_DEFAULTS.MIN_PLAYERS) return [];

    // Inject Wild White Cards ONLY if WILD_CARDS mod is enabled
    if (this.hasMod(GameMod.WILD_CARDS)) {
      this.cardPool.injectWildCards();
    }

    // Lock the player order for judge rotation
    this.playerOrder = Array.from(this.players.keys());
    shuffle(this.playerOrder);

    const powerUpsEnabled = this.hasMod(GameMod.POWERUPS);
    const doubleDownModEnabled = this.hasMod(GameMod.THE_DOUBLE_DOWN);
    const startingPowerUpCount = powerUpsEnabled
      ? getStartingPowerUpCount(this.settings.maxRounds)
      : 0;

    const events: GameEvent[] = [];
    for (const player of this.players.values()) {
      player.hand = this.cardPool.drawWhiteCards(player.handSize);
      player.powerUps = [];
      player.doubleDownCharges = doubleDownModEnabled
        ? GAME_DEFAULTS.DEFAULT_DOUBLE_DOWN_CHARGES
        : 0;

      // Deal starting power-ups ONLY when GameMod.POWERUPS is enabled
      for (let i = 0; i < startingPowerUpCount; i++) {
        player.powerUps.push(drawRandomPowerUp(this.settings.enabledPowerUpGroups));
      }

      events.push({
        target: player.id,
        event: 'HAND_UPDATE',
        payload: this.buildHandUpdate(player),
      });
    }

    // Start round 1
    events.push(...this.startNextRound());

    return events;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PHASE 1 & 2: ROUND INIT & PROMPT REVEAL
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Advances to the next round. Rotates judge, draws black card,
   * evaluates Event Cards, Character Cards, Plot Twist, Apocalypse, EMP decay.
   */
  startNextRound(): GameEvent[] {
    this.currentRound++;
    // Last round's answers leave the table (they were on show during results).
    for (const sub of this.allSubmissions()) {
      this.discardSubmissionCards(sub);
    }
    this.submissions.clear();
    this.secondAnswers.clear();
    this.vetoVotes.clear();
    this.auctionWagers.clear();
    this.judgeFirstPickId = null;
    this.judgeSecondPickId = null;
    this.reverseCardActive = false;
    this.accusations.clear();
    this.submittedAt.clear();
    this.promptOptions = null;
    this.promptChooserId = null;
    this.debateSubmissionId = null;
    this.debated = false;
    this.pendingReaction = null;
    this.defenseFinalistIds = null;
    this.deliberationStartedAt = null;
    this.revealOrder = [];
    this.vetoWindow = null;
    this.lastRoundResult = null;
    this.traitorId = null;
    this.activeEventCard = null;
    this.judgeCharacterCard = null;
    this.rhymeTimeActive = false;

    // Promote any reconnected spectating non-eliminated players back to CONNECTED
    for (const p of this.players.values()) {
      if (p.status === PlayerStatus.SPECTATING && !p.isEliminated) {
        p.status = PlayerStatus.CONNECTED;
      }
    }

    // ── Check game over ──────────────────────────────────────────────────
    const activeNonEliminated = this.getParticipatingPlayers();
    if (
      this.currentRound > this.settings.maxRounds ||
      activeNonEliminated.length < 2
    ) {
      // This round never starts: the game ends on the last one played.
      this.currentRound--;
      return this.endGame();
    }

    this.phase = GamePhase.ROUND_INIT;

    const events: GameEvent[] = [];

    // ── Apocalypse Mode Escalation (every 5 rounds) ──────────────────────
    if (
      this.hasMod(GameMod.APOCALYPSE_MODE) &&
      this.currentRound % GAME_DEFAULTS.APOCALYPSE_INTERVAL === 0
    ) {
      const escalationOrder = [
        GameMod.SPEEDRUN,
        GameMod.THE_DOUBLE_DOWN,
        GameMod.PEOPLES_COURT,
      ];
      const nextMod = escalationOrder.find((m) => !this.hasMod(m));
      if (nextMod) {
        this.settings.activeMods.push(nextMod);
        if (nextMod === GameMod.THE_DOUBLE_DOWN) {
          for (const p of this.players.values()) {
            p.doubleDownCharges += 1;
          }
        }
      }
    }

    // ── Rotate Judge (or Final Boss override on final round) ─────────────
    for (const p of this.players.values()) {
      p.isJudge = false;
      p.activeCharacterCard = null;
      p.gamblerBonusThisRound = false;
      p.sideDeckPullsThisRound = 0;
      // A keep/discard choice left unanswered last round is settled now.
      this.autoResolveWhiteChoice(p);
    }

    // The Final Boss (D11): for the last rounds the leader judges every round,
    // and each of the next players in the rankings picks one round's prompt.
    let promptChooserId: string | null = null;
    const boss = this.updateFinalBoss(activeNonEliminated);
    if (boss) {
      this.currentJudgeId = boss.bossId;
      const turn = this.currentRound - boss.startRound;
      const chooser = this.players.get(boss.challengerIds[turn] ?? '');
      if (chooser && chooser.status === PlayerStatus.CONNECTED && !chooser.isEliminated) {
        promptChooserId = chooser.id;
      }
    } else {
      this.judgeIndex = (this.judgeIndex + 1) % this.playerOrder.length;
      let attempts = 0;
      while (attempts < this.playerOrder.length) {
        const candidateId = this.playerOrder[this.judgeIndex];
        const candidate = this.players.get(candidateId);
        if (
          candidate &&
          candidate.status === PlayerStatus.CONNECTED &&
          !candidate.isEliminated
        ) {
          break;
        }
        this.judgeIndex = (this.judgeIndex + 1) % this.playerOrder.length;
        attempts++;
      }
      this.currentJudgeId = this.playerOrder[this.judgeIndex];
    }

    const judge = this.currentJudgeId ? this.players.get(this.currentJudgeId) : null;
    if (judge) {
      judge.isJudge = true;
    }

    // ── EMP & Tinfoil Hat decay ──────────────────────────────────────────
    if (this.empRoundsRemaining > 0) {
      this.empRoundsRemaining--;
    }
    for (const p of this.players.values()) {
      if (p.tinfoilHatRoundsLeft > 0) {
        p.tinfoilHatRoundsLeft--;
      }
      if (p.coneRoundsLeft > 0) {
        p.coneRoundsLeft--;
      }
    }

    // ── Character Cards (Judge Persona + Player Roles) ───────────────────
    if (this.hasMod(GameMod.VILLAIN_MODE) || this.hasMod(GameMod.CHARACTER_CARDS)) {
      this.judgeCharacterCard = drawRandomCharacterCard('JUDGE');
    }
    // Villain Mode: the persona is SECRET. Only the judge receives it (in their
    // private HAND_UPDATE); ROUND_START hides it from everyone else.
    if (this.hasMod(GameMod.VILLAIN_MODE) && judge && this.judgeCharacterCard) {
      judge.activeCharacterCard = { ...this.judgeCharacterCard, isSecret: true };
    }

    if (this.hasMod(GameMod.THE_TRAITOR)) {
      const nonJudgePlayers = this.getParticipatingPlayers().filter(
        (p) => p.id !== this.currentJudgeId,
      );
      if (nonJudgePlayers.length > 0) {
        const traitor =
          nonJudgePlayers[Math.floor(Math.random() * nonJudgePlayers.length)];
        this.traitorId = traitor.id;
        traitor.activeCharacterCard = createCharacterCard(CharacterCardType.THE_TRAITOR);
      }
    } else if (this.hasMod(GameMod.CHARACTER_CARDS)) {
      const nonJudgePlayers = this.getParticipatingPlayers().filter(
        (p) => p.id !== this.currentJudgeId,
      );
      for (const p of nonJudgePlayers) {
        const roleCard = drawRandomCharacterCard('PLAYER', [
          CharacterCardType.THE_TRAITOR,
        ]);
        p.activeCharacterCard = roleCard;
        if (roleCard?.type === CharacterCardType.THE_GAMBLER) {
          p.gamblerBonusThisRound = true;
        }
      }
    }

    // ── Plot Twist evaluation ────────────────────────────────────────────
    this.activePlotTwist = null;
    if (this.hasMod(GameMod.PLOT_TWIST)) {
      if (this.currentRound % GAME_DEFAULTS.PLOT_TWIST_INTERVAL === 0) {
        const twists = Object.values(PlotTwistType);
        this.activePlotTwist = twists[Math.floor(Math.random() * twists.length)];
      }
    }

    // ── Event Card evaluation (drawn alongside Black Card) ───────────────
    if (this.hasMod(GameMod.EVENT_CARDS)) {
      this.activeEventCard = drawRandomEventCard();
    }

    // ── Draw Black Card (or let a Final Boss challenger choose one) ──────
    if (promptChooserId) {
      const options: BlackCard[] = [];
      for (let i = 0; i < GAME_DEFAULTS.PROMPT_CHOICE_OPTIONS; i++) {
        const card = this.cardPool.drawBlackCard();
        if (!card) break;
        options.push(card);
      }
      if (options.length === 0) return this.endGame();
      this.currentBlackCard = null;
      this.promptOptions = options;
      this.promptChooserId = promptChooserId;
      this.phase = GamePhase.PROMPT_CHOICE;
      return events;
    }

    this.currentBlackCard = this.cardPool.drawBlackCard();
    if (!this.currentBlackCard) {
      return this.endGame();
    }
    return this.beginSubmission(events);
  }

  /**
   * Deals hands, applies the round's event card, announces the round, and
   * opens SUBMISSION. Runs once the black card is known.
   */
  private beginSubmission(events: GameEvent[]): GameEvent[] {
    // ── Replenish non-judge hands before round-start Event hooks ─────────
    const nonJudges = this.getParticipatingPlayers().filter(
      (p) => p.id !== this.currentJudgeId,
    );
    for (const p of nonJudges) {
      this.replenishHand(p, events);
    }

    // ── Apply immediate Event Card effects ───────────────────────────────
    if (this.activeEventCard?.type === EventCardType.COMMUNIST_ROUND && nonJudges.length > 1) {
      const oldHands = nonJudges.map((p) => p.hand);
      for (let i = 0; i < nonJudges.length; i++) {
        nonJudges[(i + 1) % nonJudges.length].hand = oldHands[i];
      }
    } else if (this.activeEventCard?.type === EventCardType.EXTRA_DRAW) {
      // Supply Drop: up to 2 bonus cards, never past the hand cap.
      for (const p of nonJudges) {
        const space = Math.max(0, this.maxWhiteCards() - p.hand.length);
        p.hand.push(...this.cardPool.drawWhiteCards(Math.min(2, space)));
      }
    }

    // ── PROMPT_REVEAL → SUBMISSION ───────────────────────────────────────
    // PROMPT_REVEAL is presentational only (the client animates the slam), so
    // the server moves straight on to SUBMISSION. Hand updates are built after
    // the switch so availability flags (e.g. side deck) reflect SUBMISSION.
    this.phase = GamePhase.PROMPT_REVEAL;
    events.push({
      target: 'all',
      event: 'ROUND_START',
      payload: this.buildRoundStartPayload(),
    });
    this.phase = GamePhase.SUBMISSION;

    // ── Send private hand updates ────────────────────────────────────────
    for (const p of this.players.values()) {
      if (p.status !== PlayerStatus.CONNECTED || p.isEliminated) continue;
      events.push({
        target: p.id,
        event: 'HAND_UPDATE',
        payload: this.buildHandUpdate(p),
      });
    }

    return events;
  }

  /**
   * The Final Boss (D11): once the last rounds begin, fix the Boss (the
   * leader; ties broken at random) and up to three challengers (the next in
   * the rankings). Returns the boss state, or null outside the boss rounds.
   */
  private updateFinalBoss(participants: InternalPlayer[]) {
    if (!this.hasMod(GameMod.THE_FINAL_BOSS)) return null;
    if (!this.finalBoss) {
      const count = Math.min(
        GAME_DEFAULTS.FINAL_BOSS_CHALLENGERS,
        Math.max(0, participants.length - 1),
        this.settings.maxRounds,
      );
      const startRound = this.settings.maxRounds - count + 1;
      if (count === 0 || this.currentRound < startRound) return null;
      const ranked = shuffle([...participants]).sort((a, b) => b.score - a.score);
      this.finalBoss = {
        bossId: ranked[0].id,
        challengerIds: ranked.slice(1, 1 + count).map((p) => p.id),
        startRound,
      };
    }
    const boss = this.players.get(this.finalBoss.bossId);
    if (!boss || boss.status !== PlayerStatus.CONNECTED || boss.isEliminated) return null;
    return this.finalBoss;
  }

  /** The Final Boss: the challenger picks this round's black card. */
  choosePrompt(playerId: string, blackCardId: string): GameEvent[] {
    if (this.phase !== GamePhase.PROMPT_CHOICE || playerId !== this.promptChooserId) return [];
    const chosen = this.promptOptions?.find((c) => c.id === blackCardId);
    if (!chosen) return [];
    return this.settlePromptChoice(chosen);
  }

  /** The challenger ran out of time: the first option is used. */
  autoChoosePrompt(): GameEvent[] {
    if (this.phase !== GamePhase.PROMPT_CHOICE || !this.promptOptions?.length) return [];
    return this.settlePromptChoice(this.promptOptions[0]);
  }

  private settlePromptChoice(chosen: BlackCard): GameEvent[] {
    for (const c of this.promptOptions ?? []) {
      if (c.id !== chosen.id) this.cardPool.discardBlackCard(c);
    }
    this.promptOptions = null;
    this.promptChooserId = null;
    this.currentBlackCard = chosen;
    return this.beginSubmission([]);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PHASE 3: SUBMISSION
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Validates one answer (the cards for one fill of the black card) and
   * resolves Wild Cards in it. Returns null if any card is invalid.
   */
  private buildAnswer(
    player: InternalPlayer,
    cardIds: string[],
    wildOverrides: WildCardOverride[],
  ): { cards: WhiteCard[]; overrides: WildCardOverride[] } | null {
    const cards: WhiteCard[] = [];
    const overrides: WildCardOverride[] = [];

    for (const cardId of cardIds) {
      const card = player.hand.find((c) => c.id === cardId);
      if (!card) return null;

      if (card.wildType === 'BLANK') {
        const override = wildOverrides.find((o) => o.cardId === cardId);
        const customText = override?.customText?.trim().slice(0, GAME_DEFAULTS.BLANK_CARD_MAX_LENGTH);
        if (!customText) return null; // Blank card requires non-empty custom text
        cards.push({ ...card, text: customText });
        overrides.push({ cardId, customText });
      } else if (card.wildType === 'IMPERSONATE') {
        const override = wildOverrides.find((o) => o.cardId === cardId);
        const targetId = override?.targetPlayerId;
        const target = targetId ? this.players.get(targetId) : undefined;
        if (
          !target ||
          target.id === player.id ||
          target.id === this.currentJudgeId ||
          target.isEliminated ||
          target.status !== PlayerStatus.CONNECTED
        ) {
          return null; // Impersonate requires a valid non-judge opponent
        }
        cards.push({ ...card });
        overrides.push({ cardId, targetPlayerId: targetId });
      } else {
        cards.push(card);
      }
    }
    return { cards, overrides };
  }

  /**
   * Processes a player's card submission (including Wild Card validation and
   * Double Down).
   *
   * Double Down (owner rule, 2 Dec 2026): the player submits a SECOND,
   * separate answer (`doubleDownWhiteCardIds`). Both go to the judge as
   * independent anonymous entries. A win with either scores the normal +1;
   * if neither wins, the player loses 1 point. Because it can cost a point,
   * it needs at least 1 point to use.
   */
  submitCards(
    playerId: string,
    whiteCardIds: string[],
    isDoubleDown: boolean = false,
    wildOverrides: WildCardOverride[] = [],
    doubleDownWhiteCardIds: string[] = [],
  ): GameEvent[] {
    if (this.phase !== GamePhase.SUBMISSION) return [];

    const player = this.players.get(playerId);
    if (!player || player.isEliminated) return [];
    if (playerId === this.currentJudgeId) return [];
    if (this.submissions.has(playerId)) return [];

    // Each answer must match the black card's pick count
    const requiredPicks = this.currentBlackCard?.pickCount ?? 1;
    if (whiteCardIds.length !== requiredPicks) return [];
    const secondIds = isDoubleDown ? doubleDownWhiteCardIds : [];
    if (isDoubleDown && secondIds.length !== requiredPicks) return [];

    // No card may be used twice, within or across the two answers
    const allIds = [...whiteCardIds, ...secondIds];
    if (new Set(allIds).size !== allIds.length) return [];

    const first = this.buildAnswer(player, whiteCardIds, wildOverrides);
    if (!first) return [];
    const second = isDoubleDown ? this.buildAnswer(player, secondIds, wildOverrides) : null;
    if (isDoubleDown && !second) return [];

    const events: GameEvent[] = [];

    // ── Double Down eligibility & consumption ────────────────────────────
    // Needs ≥1 point (it can cost one), plus one of:
    //   1) the Gambler's free Double Down this round, or
    //   2) a charge (THE_DOUBLE_DOWN mod's free use, or an activated card), or
    //   3) POWERUPS on (not EMP-jammed) and a DOUBLE_DOWN power-up in the tray.
    if (isDoubleDown) {
      if (player.score < 1) return [];
      if (player.gamblerBonusThisRound) {
        player.gamblerBonusThisRound = false;
      } else if (player.doubleDownCharges > 0) {
        player.doubleDownCharges -= 1;
      } else if (this.hasMod(GameMod.POWERUPS) && this.empRoundsRemaining === 0) {
        const ddIndex = player.powerUps.findIndex(
          (pu) => pu.type === PowerUpType.DOUBLE_DOWN,
        );
        if (ddIndex === -1) return [];
        const [consumed] = player.powerUps.splice(ddIndex, 1);
        const def = POWERUP_REGISTRY[PowerUpType.DOUBLE_DOWN];
        events.push({
          target: 'all',
          event: 'POWERUP_TRIGGERED',
          payload: {
            powerUpId: consumed.id,
            powerUpType: PowerUpType.DOUBLE_DOWN,
            activatedByPlayerId: playerId,
            animationCue: def.animationCue,
            audioCue: def.audioCue,
          } satisfies PowerUpTriggeredPayload,
        });
      } else {
        // Vanilla mode or no Double Down charge/card available -> reject
        return [];
      }
    }

    // Remove submitted cards from hand
    player.hand = player.hand.filter((c) => !allIds.includes(c.id));
    // Submitting settles any open keep/discard choice (first cards offered are kept).
    this.autoResolveWhiteChoice(player);

    // Create submission record(s)
    const makeSubmission = (answer: { cards: WhiteCard[]; overrides: WildCardOverride[] }) => ({
      submissionId: uid('sub'),
      playerId,
      whiteCards: answer.cards,
      isDoubleDown,
      ...(answer.overrides.length > 0 ? { wildOverrides: answer.overrides } : {}),
    });
    this.submissions.set(playerId, makeSubmission(first));
    this.submittedAt.set(playerId, ++this.submissionCounter);
    if (second) this.secondAnswers.set(playerId, makeSubmission(second));

    const expectedSubmissions = this.getParticipatingPlayers().filter(
      (p) => p.id !== this.currentJudgeId,
    ).length;

    const ackPayload: SubmissionReceivedPayload = {
      playerId,
      totalSubmissions: this.submissions.size,
      totalExpected: expectedSubmissions,
    };
    events.push({ target: 'all', event: 'SUBMISSION_RECEIVED', payload: ackPayload });

    events.push({
      target: playerId,
      event: 'HAND_UPDATE',
      payload: this.buildHandUpdate(player),
    });

    if (this.submissions.size >= expectedSubmissions) {
      events.push(...this.advanceToInterception());
    }

    return events;
  }

  /**
   * Takes back a player's whole submission (both answers if they doubled
   * down): cards return to their hand, a spent Double Down is refunded.
   */
  private withdrawSubmission(player: InternalPlayer): void {
    const primary = this.submissions.get(player.id);
    if (!primary) return;
    const second = this.secondAnswers.get(player.id);
    for (const sub of [primary, second]) {
      if (sub) player.hand.push(...this.restoreWildCards(sub.whiteCards));
    }
    if (primary.isDoubleDown) player.doubleDownCharges += 1;
    this.submissions.delete(player.id);
    this.secondAnswers.delete(player.id);
  }

  // ── Side Deck (GameMod.SIDE_DECK) ──────────────────────────────────────
  //
  // Owner rules (2 Dec 2026):
  //   • Not part of vanilla: only exists when the SIDE_DECK mod is on.
  //   • Once per round, during SUBMISSION, before you've submitted. Never the judge.
  //   • Pulls 2 white cards. Costs 1 point only if the host turned point cost on.
  //   • White hand cap: if the pulled cards don't all fit, the player chooses
  //     which to keep (WHITE_CARD_CHOICE → RESOLVE_WHITE_CHOICE).
  //   • With POWERUPS on, a pull can also yield a power-up (5-slot tray rules).

  /** Most white cards a player may hold at any moment. */
  maxWhiteCards(): number {
    return this.settings.handSize + GAME_DEFAULTS.HAND_CAP_EXTRA;
  }

  /** Whether this player may use the side deck right now. */
  private canSideDeckDraw(player: InternalPlayer): boolean {
    if (!this.hasMod(GameMod.SIDE_DECK)) return false;
    if (this.phase !== GamePhase.SUBMISSION) return false;
    if (player.isEliminated || player.status !== PlayerStatus.CONNECTED) return false;
    if (player.id === this.currentJudgeId || this.submissions.has(player.id)) return false;
    if (player.sideDeckPullsThisRound >= GAME_DEFAULTS.SIDE_DECK_PULLS_PER_ROUND) return false;
    if (player.pendingWhiteChoice) return false;
    if (player.hand.length >= this.maxWhiteCards()) return false;
    if (this.sideDeckCostsPoint() && player.score < GAME_DEFAULTS.SIDE_DECK_COST) return false;
    return true;
  }

  private sideDeckCostsPoint(): boolean {
    return this.settings.sideDeckCostsPoint !== false;
  }

  /** Side-deck pull: 2 extra white cards (and a power-up roll when POWERUPS is on). */
  sideDeckDraw(playerId: string): GameEvent[] {
    const player = this.players.get(playerId);
    if (!player || !this.canSideDeckDraw(player)) return [];

    if (this.sideDeckCostsPoint()) {
      player.score -= GAME_DEFAULTS.SIDE_DECK_COST;
    }
    player.sideDeckPullsThisRound += 1;

    const events: GameEvent[] = [];
    this.giveWhiteCards(
      player,
      this.cardPool.drawWhiteCards(GAME_DEFAULTS.SIDE_DECK_DRAW_COUNT),
      events,
    );
    this.tryPullPowerUpFromDeck(player, events);

    events.push({
      target: playerId,
      event: 'HAND_UPDATE',
      payload: this.buildHandUpdate(player),
    });
    return events;
  }

  /**
   * Adds pulled white cards to a hand, respecting the hand cap. If they don't
   * all fit, nothing is added yet: the player gets a WHITE_CARD_CHOICE to pick
   * which ones to keep. If there's no room at all, the cards go to the discard.
   */
  private giveWhiteCards(player: InternalPlayer, cards: WhiteCard[], events: GameEvent[]): void {
    if (cards.length === 0) return;
    this.autoResolveWhiteChoice(player);

    const space = this.maxWhiteCards() - player.hand.length;
    if (cards.length <= space) {
      player.hand.push(...cards);
      return;
    }
    if (space <= 0) {
      this.cardPool.discardWhiteCards(cards);
      return;
    }
    player.pendingWhiteChoice = { offeredCards: cards, keepCount: space };
    events.push({
      target: player.id,
      event: 'WHITE_CARD_CHOICE',
      payload: player.pendingWhiteChoice,
    });
  }

  /**
   * The player picks which offered white cards to keep (up to keepCount).
   * The rest go to the discard pile. Invalid picks are rejected and the choice
   * stays open.
   */
  resolveWhiteChoice(playerId: string, keepCardIds: string[]): GameEvent[] {
    const player = this.players.get(playerId);
    const choice = player?.pendingWhiteChoice;
    if (!player || !choice) return [];

    const offeredIds = new Set(choice.offeredCards.map((c) => c.id));
    const keepIds = new Set(keepCardIds);
    if (keepIds.size !== keepCardIds.length) return [];
    if (keepIds.size > choice.keepCount) return [];
    if (![...keepIds].every((id) => offeredIds.has(id))) return [];

    player.hand.push(...choice.offeredCards.filter((c) => keepIds.has(c.id)));
    this.cardPool.discardWhiteCards(choice.offeredCards.filter((c) => !keepIds.has(c.id)));
    player.pendingWhiteChoice = null;

    return [{ target: player.id, event: 'HAND_UPDATE', payload: this.buildHandUpdate(player) }];
  }

  /** Settles an unanswered choice by keeping the first offered cards. */
  private autoResolveWhiteChoice(player: InternalPlayer): void {
    const choice = player.pendingWhiteChoice;
    if (!choice) return;
    player.hand.push(...choice.offeredCards.slice(0, choice.keepCount));
    this.cardPool.discardWhiteCards(choice.offeredCards.slice(choice.keepCount));
    player.pendingWhiteChoice = null;
  }

  /** Throws away an unanswered choice (used when the whole hand is being replaced). */
  private discardWhiteChoice(player: InternalPlayer): void {
    if (!player.pendingWhiteChoice) return;
    this.cardPool.discardWhiteCards(player.pendingWhiteChoice.offeredCards);
    player.pendingWhiteChoice = null;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PHASE 4: INTERCEPTION
  // ═══════════════════════════════════════════════════════════════════════════

  private advanceToInterception(): GameEvent[] {
    this.phase = GamePhase.INTERCEPTION;
    return [];
  }

  /**
   * Called by the gateway after the interception window closes.
   * Resolves any IMPERSONATE Wild Cards, transitions to DELIBERATION, and
   * reveals submissions anonymously to the judge.
   */
  advanceToDeliberation(): GameEvent[] {
    this.phase = GamePhase.DELIBERATION;
    this.deliberationStartedAt = Date.now();

    // Resolve any IMPERSONATE Wild Cards using target players' final submissions
    for (const sub of this.allSubmissions()) {
      if (!sub.wildOverrides) continue;
      for (const override of sub.wildOverrides) {
        if (!override.targetPlayerId) continue;
        const card = sub.whiteCards.find((c) => c.id === override.cardId);
        if (!card || card.wildType !== 'IMPERSONATE') continue;

        const targetSub = this.submissions.get(override.targetPlayerId);
        if (targetSub && targetSub.whiteCards.length > 0) {
          const copiedText = targetSub.whiteCards
            .map((c) =>
              c.wildType === 'IMPERSONATE'
                ? '🎭 [Mirror Loop]'
                : c.text,
            )
            .join(' + ');
          card.text = copiedText;
        } else {
          card.text = '🎭 [Target failed to submit]';
        }
      }
    }

    const submissionsList = shuffle(this.allSubmissions());
    this.revealOrder = submissionsList.map((s) => s.submissionId);

    // Anonymous: no player IDs and no Double Down flag (two flagged entries
    // would tell the judge they came from the same player).
    const revealPayload: CardsRevealedPayload = {
      submissions: submissionsList.map((s) => ({
        submissionId: s.submissionId,
        whiteCards: s.whiteCards,
      })),
    };

    return [{ target: 'all', event: 'CARDS_REVEALED', payload: revealPayload }];
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PHASE 5 & 6: DELIBERATION, VERDICT & VETO
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Judge picks the winning submission. With Unhinged Debate on, the pick is
   * contested first (DEBATE); otherwise it goes straight to the verdict.
   */
  judgePickWinner(
    submissionId: string,
    secondPlaceSubmissionId?: string,
    autoResolve?: boolean,
  ): GameEvent[] {
    if (this.phase !== GamePhase.DELIBERATION) return [];
    // A power-up is still waiting out its NOPE! window (e.g. a Steal, D4).
    if (this.pendingReaction) return [];

    const winningSub = this.findSubmission(submissionId);
    if (!winningSub) return [];

    this.judgeFirstPickId = submissionId;
    if (secondPlaceSubmissionId && this.findSubmission(secondPlaceSubmissionId)) {
      this.judgeSecondPickId = secondPlaceSubmissionId;
    } else if (this.defenseFinalistIds) {
      this.judgeSecondPickId =
        this.defenseFinalistIds.find((id) => id !== submissionId) || null;
    } else {
      const otherSub = this.allSubmissions().find(
        (s) => s.submissionId !== submissionId,
      );
      this.judgeSecondPickId = otherSub ? otherSub.submissionId : null;
    }

    // Unhinged Debate (D12): everyone else gets to argue against the pick.
    if (this.hasMod(GameMod.UNHINGED_DEBATE) && !this.debated) {
      this.debateSubmissionId = submissionId;
      this.phase = GamePhase.DEBATE;
      return [{ target: 'all', event: 'DEBATE_STARTED', payload: { submissionId } }];
    }

    return this.proceedToVerdict(winningSub, autoResolve);
  }

  /**
   * Unhinged Debate (D12): after the debate the judge keeps their pick (null)
   * or switches to another answer. Called with null when time runs out.
   */
  debateVerdict(submissionId: string | null): GameEvent[] {
    if (this.phase !== GamePhase.DEBATE || this.pendingReaction) return [];
    const original = this.debateSubmissionId!;
    const finalId = submissionId && this.findSubmission(submissionId) ? submissionId : original;
    this.debated = true;
    this.debateSubmissionId = null;
    this.phase = GamePhase.DELIBERATION;
    return this.judgePickWinner(finalId);
  }

  /**
   * Opens the verdict window, or resolves straight away. With Power-Ups on
   * there's ALWAYS a short objection pause (D5), so the pause can't reveal
   * that someone holds a Reverse Card. People's Court gets its vote window.
   */
  private proceedToVerdict(winningSub: Submission, autoResolve?: boolean): GameEvent[] {
    this.phase = GamePhase.VERDICT_AND_VETO;
    const events: GameEvent[] = [];
    const shouldAutoResolve =
      autoResolve ?? (!this.hasMod(GameMod.PEOPLES_COURT) && !this.hasMod(GameMod.POWERUPS));

    if (!shouldAutoResolve) {
      if (this.hasMod(GameMod.PEOPLES_COURT)) {
        const nonJudgePlayers = this.getParticipatingPlayers().filter(
          (p) => p.id !== this.currentJudgeId,
        );
        const requiredVotes = Math.ceil(
          nonJudgePlayers.length * GAME_DEFAULTS.PEOPLES_COURT_THRESHOLD,
        );
        this.vetoWindow = { initialWinnerId: winningSub.playerId, requiredVotes };

        events.push({
          target: 'all',
          event: 'PEOPLES_COURT_VETO_WINDOW',
          payload: {
            initialWinnerId: winningSub.playerId,
            windowDurationSeconds: GAME_DEFAULTS.DEFAULT_VETO_TIMER,
            requiredVotes,
          },
        });
      }
      return events;
    }

    events.push(...this.resolveVerdict());
    return events;
  }

  /**
   * The Traitor (D9): during deliberation, non-judge players may accuse
   * someone of being the Traitor. You can change your accusation.
   */
  accuse(accuserId: string, accusedId: string): GameEvent[] {
    if (!this.hasMod(GameMod.THE_TRAITOR) || this.phase !== GamePhase.DELIBERATION) return [];
    const isCandidate = (id: string) => {
      const p = this.players.get(id);
      return Boolean(p && !p.isEliminated && p.status === PlayerStatus.CONNECTED && id !== this.currentJudgeId);
    };
    if (accuserId === accusedId || !isCandidate(accuserId) || !isCandidate(accusedId)) return [];
    this.accusations.set(accuserId, accusedId);
    return [];
  }

  /**
   * Whether non-judge players may force a random verdict (TRIGGER_AFK_ACTION).
   * Allowed only once the judge is clearly stalling: either they've dropped
   * out, or the grace period since the cards were revealed has passed.
   * Without this, any player could override the judge the instant cards flip.
   */
  canForceJudgeAfk(now: number = Date.now()): boolean {
    if (this.phase !== GamePhase.DELIBERATION) return false;
    const judge = this.currentJudgeId ? this.players.get(this.currentJudgeId) : undefined;
    if (!judge || judge.status !== PlayerStatus.CONNECTED) return true;
    if (this.deliberationStartedAt === null) return false;
    return now - this.deliberationStartedAt >= GAME_DEFAULTS.JUDGE_AFK_GRACE * 1000;
  }

  /**
   * Picks a random winner on the judge's behalf (judge timer expired, or the
   * table resolved an AFK judge). Respects Defense Attorney finalists.
   */
  judgeAutoPick(): GameEvent[] {
    if (this.phase !== GamePhase.DELIBERATION || this.pendingReaction) return [];
    const pool = this.defenseFinalistIds
      ? [...this.defenseFinalistIds]
      : this.allSubmissions().map((s) => s.submissionId);
    if (pool.length === 0) {
      // Nobody submitted: skip the round without awarding anything.
      if (this.currentBlackCard) this.cardPool.discardBlackCard(this.currentBlackCard);
      return this.startNextRound();
    }
    const pick = pool[Math.floor(Math.random() * pool.length)];
    return this.judgePickWinner(pick);
  }

  /**
   * Defense Attorney mode: Judge selects top-2 finalists.
   */
  judgePickFinalists(finalistSubmissionIds: [string, string]): GameEvent[] {
    if (this.phase !== GamePhase.DELIBERATION) return [];
    if (!this.hasMod(GameMod.DEFENSE_ATTORNEY)) return [];

    const sub1 = this.findSubmission(finalistSubmissionIds[0]);
    const sub2 = this.findSubmission(finalistSubmissionIds[1]);
    if (!sub1 || !sub2) return [];

    this.defenseFinalistIds = finalistSubmissionIds;

    return [
      {
        target: 'all',
        event: 'DEFENSE_ATTORNEY_FINALISTS',
        payload: {
          finalistOne: {
            submissionId: sub1.submissionId,
            playerId: sub1.playerId,
            text: sub1.whiteCards.map((c) => c.text).join(' + '),
          },
          finalistTwo: {
            submissionId: sub2.submissionId,
            playerId: sub2.playerId,
            text: sub2.whiteCards.map((c) => c.text).join(' + '),
          },
          timerSeconds: this.settings.defenseTimerSeconds,
        },
      },
    ];
  }

  /**
   * Processes a People's Court veto vote. Only active non-judge players vote,
   * once each. The vote closes early when the outcome is already decided.
   * THE_HECKLER Character Card counts as 2 votes.
   */
  castVetoVote(playerId: string, voteToOverrule: boolean): GameEvent[] {
    if (this.phase !== GamePhase.VERDICT_AND_VETO || !this.hasMod(GameMod.PEOPLES_COURT)) return [];
    if (!this.vetoWindow || this.vetoVotes.has(playerId)) return [];
    const eligible = this.getParticipatingPlayers().filter((p) => p.id !== this.currentJudgeId);
    if (!eligible.some((p) => p.id === playerId)) return [];

    this.vetoVotes.set(playerId, voteToOverrule);

    const allVoted = eligible.every((p) => this.vetoVotes.has(p.id));
    if ((this.weightedVetoCount() >= this.vetoWindow.requiredVotes || allVoted) && !this.pendingReaction) {
      return this.resolveVerdict();
    }
    return [];
  }

  private weightedVetoCount(): number {
    let count = 0;
    for (const [pid, voted] of this.vetoVotes) {
      if (!voted) continue;
      const p = this.players.get(pid);
      count += p?.activeCharacterCard?.type === CharacterCardType.THE_HECKLER ? 2 : 1;
    }
    return count;
  }

  /**
   * Finalises the round winner after all veto/reverse effects are resolved.
   */
  resolveVerdict(): GameEvent[] {
    this.phase = GamePhase.SCORE_AND_DECAY;

    let winningSubmissionId = this.judgeFirstPickId!;

    // ── People's Court veto check ────────────────────────────────────────
    if (this.hasMod(GameMod.PEOPLES_COURT) && this.vetoVotes.size > 0) {
      const vetoCount = this.weightedVetoCount();

      const nonJudgePlayers = this.getParticipatingPlayers().filter(
        (p) => p.id !== this.currentJudgeId,
      );
      const threshold = Math.ceil(
        nonJudgePlayers.length * GAME_DEFAULTS.PEOPLES_COURT_THRESHOLD,
      );

      if (vetoCount >= threshold) {
        const otherSubs = this.allSubmissions().filter(
          (s) => s.submissionId !== winningSubmissionId,
        );
        if (otherSubs.length > 0) {
          winningSubmissionId =
            otherSubs[Math.floor(Math.random() * otherSubs.length)].submissionId;
        }
      }
    }

    // ── Reverse Card check ───────────────────────────────────────────────
    if (this.reverseCardActive) {
      if (this.judgeSecondPickId) {
        winningSubmissionId = this.judgeSecondPickId;
      } else {
        const otherSubs = this.allSubmissions().filter(
          (s) => s.submissionId !== winningSubmissionId,
        );
        if (otherSubs.length > 0) {
          winningSubmissionId = otherSubs[0].submissionId;
        }
      }
    }

    const winningSub = this.findSubmission(winningSubmissionId);
    if (!winningSub) {
      const firstSub = this.allSubmissions()[0];
      if (!firstSub) return this.startNextRound();
      return this.awardRound(firstSub);
    }

    return this.awardRound(winningSub);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PHASE 7: SCORE & DECAY
  // ═══════════════════════════════════════════════════════════════════════════

  private awardRound(winningSub: Submission): GameEvent[] {
    const events: GameEvent[] = [];
    const winner = this.players.get(winningSub.playerId);
    if (!winner) return this.startNextRound();

    // ── Award base point (+ Event / Double Down multipliers) ─────────────
    // A win is always +1. Double Down improves your odds (two entries), not the payout.
    let pointsAwarded = 1;
    if (this.activeEventCard?.type === EventCardType.DOUBLE_JEOPARDY) {
      pointsAwarded += 1;
    }

    winner.score += pointsAwarded;
    winner.consecutiveLosses = 0;
    winner.winStreak++;

    // ── Double Down penalty: doubled down and neither answer won → −1 ────
    for (const sub of this.submissions.values()) {
      if (!sub.isDoubleDown || sub.playerId === winningSub.playerId) continue;
      const loser = this.players.get(sub.playerId);
      if (loser) {
        loser.score = Math.max(0, loser.score - 1);
      }
    }

    // ── Auction wager settlement ─────────────────────────────────────────
    if (this.hasMod(GameMod.THE_AUCTION)) {
      for (const [pid, wager] of this.auctionWagers) {
        const p = this.players.get(pid);
        if (!p) continue;
        if (pid === winningSub.playerId) {
          p.score += wager;
        } else {
          p.score = Math.max(0, p.score - wager);
        }
      }
    }

    // ── The Traitor (D9): caught by majority accusation, or gets away ─────
    let traitorResult: RoundEndPayload['traitor'];
    if (this.hasMod(GameMod.THE_TRAITOR) && this.traitorId) {
      const traitor = this.players.get(this.traitorId);
      if (traitor) {
        const accusers = this.getParticipatingPlayers().filter(
          (p) => p.id !== this.currentJudgeId && p.id !== this.traitorId,
        );
        const votes = accusers.filter((p) => this.accusations.get(p.id) === this.traitorId).length;
        const caught = accusers.length > 0 && votes * 2 > accusers.length;
        traitor.score = caught ? Math.max(0, traitor.score - 1) : traitor.score + 1;
        traitorResult = { playerId: traitor.id, playerName: traitor.name, caught, votes };
      }
    }

    // ── Last Man Standing (D10): the game strikes the lowest-ranked player
    //    who wasn't judging. Ties go to whoever played latest. ─────────────
    let strikeResult: RoundEndPayload['strike'];
    if (this.hasMod(GameMod.LAST_MAN_STANDING)) {
      const pool = this.getParticipatingPlayers().filter((p) => p.id !== this.currentJudgeId);
      if (pool.length > 1) {
        const lowest = Math.min(...pool.map((p) => p.score));
        const latest = (p: InternalPlayer) => this.submittedAt.get(p.id) ?? Number.MAX_SAFE_INTEGER;
        const struck = pool
          .filter((p) => p.score === lowest)
          .sort((a, b) => latest(b) - latest(a))[0];
        struck.strikes += 1;
        const eliminated = struck.strikes >= GAME_DEFAULTS.LAST_MAN_STANDING_MAX_STRIKES;
        if (eliminated) {
          struck.isEliminated = true;
          struck.status = PlayerStatus.SPECTATING;
        }
        strikeResult = {
          playerId: struck.id,
          playerName: struck.name,
          strikes: struck.strikes,
          eliminated,
        };
      }
    }

    // ── Consecutive loss tracking & Survival Mode ────────────────────────
    for (const p of this.players.values()) {
      if (p.id === this.currentJudgeId || p.isEliminated) continue;
      if (p.id === winningSub.playerId) continue;

      p.consecutiveLosses++;
      p.winStreak = 0;

      if (
        this.hasMod(GameMod.SURVIVAL_MODE) &&
        p.consecutiveLosses >= GAME_DEFAULTS.SURVIVAL_MODE_LOSS_STREAK
      ) {
        p.handSize = Math.max(GAME_DEFAULTS.MIN_HAND_SIZE, p.handSize - 1);
        p.consecutiveLosses = 0;
      }
    }

    // ── Black card back to the pool. The submitted white cards stay on the
    //    table for the results pause; startNextRound() discards them. ──────
    if (this.currentBlackCard) {
      this.cardPool.discardBlackCard(this.currentBlackCard);
    }

    const scores: Record<string, number> = {};
    for (const p of this.players.values()) {
      scores[p.id] = p.score;
    }

    this.roundHistory.push({
      round: this.currentRound,
      blackCard: this.currentBlackCard!,
      winnerId: winner.id,
      winnerName: winner.name,
    });

    const roundEndPayload: RoundEndPayload = {
      ...(traitorResult ? { traitor: traitorResult } : {}),
      ...(strikeResult ? { strike: strikeResult } : {}),
      winnerPlayerId: winner.id,
      winnerName: winner.name,
      winningSubmission: winningSub,
      scores,
      animationCue: 'VICTORY_STAMP',
      audioCue: 'SFX_CROWD_CHEER',
    };

    events.push({ target: 'all', event: 'ROUND_END', payload: roundEndPayload });

    // ── Results pause: show the winner; the socket layer's timer then calls
    //    advanceFromResults() to start the next round (or end the game). ──
    this.phase = GamePhase.ROUND_RESULTS;
    this.lastRoundResult = roundEndPayload;

    return events;
  }

  /** Leaves the ROUND_RESULTS pause: starts the next round, or ends the game. */
  advanceFromResults(): GameEvent[] {
    if (this.phase !== GamePhase.ROUND_RESULTS) return [];
    // "First to X points" (D3): someone got there, so the game ends now.
    const target = this.settings.pointsToWin ?? 0;
    if (target > 0 && Array.from(this.players.values()).some((p) => p.score >= target)) {
      return this.endGame();
    }
    return this.startNextRound();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // GAME OVER
  // ═══════════════════════════════════════════════════════════════════════════

  private endGame(): GameEvent[] {
    this.phase = GamePhase.GAME_OVER;

    const sortedPlayers = Array.from(this.players.values()).sort(
      (a, b) => b.score - a.score,
    );

    const finalScores = sortedPlayers.map((p) => ({
      playerId: p.id,
      playerName: p.name,
      score: p.score,
    }));

    const winner = sortedPlayers[0];

    const payload: GameOverPayload = {
      finalScores,
      winnerId: winner?.id ?? '',
      winnerName: winner?.name ?? '',
    };

    this.finalScores = payload;
    this.gameOverAt = Date.now();
    this.lastRoundResult = null;

    return [{ target: 'all', event: 'GAME_OVER', payload }];
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // POWER-UP ACTIVATION & OVERFLOW DISCARD (Only when POWERUPS mod is enabled)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * A player plays a power-up from their tray. Self-only cards take effect at
   * once. Cards that hit someone else wait out a NOPE! window first (D4/D8):
   * TARGETED cards (Steal, Hand Shackle, Cone of Shame) privately warn the
   * target, who gets 5 s to NOPE! them; PUBLIC cards (Nuclear Option, EMP,
   * Hand Knockout, Reverse, Rhyme Time) can be NOPE'd by anyone else. The
   * socket layer calls resolvePendingReaction() when the window closes.
   */
  activatePowerUp(
    playerId: string,
    powerUpId: string,
    targetPlayerId?: string,
  ): GameEvent[] {
    if (!this.hasMod(GameMod.POWERUPS)) return [];
    if (this.pendingReaction) return []; // one at a time

    const player = this.players.get(playerId);
    if (!player || player.isEliminated) return [];
    if (!this.canUsePowerUps(player)) return [];

    const puIndex = player.powerUps.findIndex((pu) => pu.id === powerUpId);
    if (puIndex === -1) return [];
    const puCard = player.powerUps[puIndex];
    const puDef = POWERUP_REGISTRY[puCard.type];
    if (puCard.type === PowerUpType.NOPE) return []; // answered with playNope()

    if (!this.isValidPowerUpTiming(puDef.timing)) return [];
    if (!this.isValidPowerUpTarget(puCard.type, playerId, targetPlayerId)) return [];

    // Remove from inventory
    player.powerUps.splice(puIndex, 1);

    if (puDef.reaction === 'NONE') {
      return this.applyPowerUp(puCard, playerId, targetPlayerId);
    }

    this.pendingReaction = {
      id: uid('react'),
      card: puCard,
      playerId,
      targetPlayerId,
      kind: puDef.reaction,
      nopes: [],
      endsAt: Date.now() + GAME_DEFAULTS.REACTION_WINDOW_SECONDS * 1000,
    };
    return [
      ...this.reactionCues(),
      { target: playerId, event: 'HAND_UPDATE', payload: this.buildHandUpdate(player) },
    ];
  }

  /** EMP jams everyone except Tinfoil Hat wearers (GDD §4.2). */
  private canUsePowerUps(player: InternalPlayer): boolean {
    return this.empRoundsRemaining === 0 || player.tinfoilHatRoundsLeft > 0;
  }

  /**
   * Who may NOPE! the pending card right now. Nobody can NOPE! the last card
   * they played themselves. TARGETED: the target answers the card, then the
   * player can answer the target's NOPE!, and so on. PUBLIC: anyone else.
   */
  private mayNope(playerId: string): boolean {
    const r = this.pendingReaction;
    if (!r) return false;
    const last = r.nopes.length > 0 ? r.nopes[r.nopes.length - 1].playerId : r.playerId;
    if (playerId === last) return false;
    const p = this.players.get(playerId);
    if (!p || p.isEliminated || p.status === PlayerStatus.DISCONNECTED) return false;
    if (r.kind === 'TARGETED') {
      return r.nopes.length % 2 === 0 ? playerId === r.targetPlayerId : playerId === r.playerId;
    }
    return true;
  }

  /** Plays a NOPE! on the open reaction window (D8). Restarts the 5 s window. */
  playNope(playerId: string, reactionId: string): GameEvent[] {
    const r = this.pendingReaction;
    if (!r || r.id !== reactionId || !this.mayNope(playerId)) return [];
    const player = this.players.get(playerId)!;
    if (!this.canUsePowerUps(player)) return [];
    const idx = player.powerUps.findIndex((pu) => pu.type === PowerUpType.NOPE);
    if (idx === -1) return [];
    const [nope] = player.powerUps.splice(idx, 1);
    r.nopes.push({ playerId, cardId: nope.id });
    r.endsAt = Date.now() + GAME_DEFAULTS.REACTION_WINDOW_SECONDS * 1000;
    return [
      ...this.reactionCues(),
      { target: playerId, event: 'HAND_UPDATE', payload: this.buildHandUpdate(player) },
    ];
  }

  /**
   * The NOPE! window closed: an odd number of NOPE!s cancels the card (it's
   * spent either way); otherwise it takes effect. If the game moved on so the
   * card can no longer apply, it's returned to the player.
   */
  resolvePendingReaction(): GameEvent[] {
    const r = this.pendingReaction;
    if (!r) return [];
    this.pendingReaction = null;
    const viewers = this.reactionViewers(r);

    if (r.nopes.length % 2 === 1) {
      return viewers.map((id) => ({
        target: id,
        event: 'POWERUP_CANCELLED',
        payload: { powerUpType: r.card.type },
      }));
    }

    const def = POWERUP_REGISTRY[r.card.type];
    const stillValid =
      this.isValidPowerUpTiming(def.timing) &&
      this.isValidPowerUpTarget(r.card.type, r.playerId, r.targetPlayerId);
    const player = this.players.get(r.playerId);
    if (!stillValid || !player) {
      if (player && player.powerUps.length < GAME_DEFAULTS.MAX_POWERUPS) player.powerUps.push(r.card);
      return player
        ? [{ target: player.id, event: 'HAND_UPDATE', payload: this.buildHandUpdate(player) }]
        : [];
    }
    return this.applyPowerUp(r.card, r.playerId, r.targetPlayerId);
  }

  /** Who is told about a pending card: TARGETED → target and player; PUBLIC → everyone. */
  private reactionViewers(r: PendingReaction): string[] {
    if (r.kind === 'TARGETED') return [r.playerId, r.targetPlayerId!];
    return Array.from(this.players.keys());
  }

  /** What `playerId` may see of the pending card (never who played it). */
  reactionViewFor(playerId: string): ReactionView | null {
    const r = this.pendingReaction;
    if (!r || !this.reactionViewers(r).includes(playerId)) return null;
    const role =
      playerId === r.playerId ? 'PLAYER' : playerId === r.targetPlayerId ? 'TARGET' : 'WITNESS';
    const holder = this.players.get(playerId);
    const holdsNope = Boolean(holder?.powerUps.some((pu) => pu.type === PowerUpType.NOPE));
    return {
      id: r.id,
      powerUpType: r.card.type,
      role,
      endsAt: r.endsAt,
      cancelled: r.nopes.length % 2 === 1,
      canNope: holdsNope && this.mayNope(playerId) && Boolean(holder && this.canUsePowerUps(holder)),
    };
  }

  /** REACTION_WINDOW cues for everyone allowed to see the pending card. */
  private reactionCues(): GameEvent[] {
    const r = this.pendingReaction;
    if (!r) return [];
    return this.reactionViewers(r).map((id) => ({
      target: id,
      event: 'REACTION_WINDOW',
      payload: this.reactionViewFor(id),
    }));
  }

  /** Applies a power-up's effect and announces it. */
  private applyPowerUp(puCard: PowerUpCard, playerId: string, targetPlayerId?: string): GameEvent[] {
    const player = this.players.get(playerId)!;
    const puDef = POWERUP_REGISTRY[puCard.type];
    const events: GameEvent[] = [];

    // Announce it. Targeted cards are anonymous (D4); Steal and X-Ray stay
    // between the people involved; the Cone of Shame is public on purpose.
    const announcement = {
      powerUpId: puCard.id,
      powerUpType: puCard.type,
      ...(puDef.reaction === 'TARGETED' ? {} : { activatedByPlayerId: playerId }),
      targetPlayerId,
      animationCue: puDef.animationCue,
      audioCue: puDef.audioCue,
    } satisfies PowerUpTriggeredPayload;
    const secretTo =
      puCard.type === PowerUpType.STEAL_YOUR_ANSWER || puCard.type === PowerUpType.HAND_SHACKLE
        ? [playerId, targetPlayerId!]
        : puCard.type === PowerUpType.XRAY_SPECS
          ? [playerId]
          : null;
    if (secretTo) {
      for (const id of secretTo) events.push({ target: id, event: 'POWERUP_TRIGGERED', payload: announcement });
    } else {
      events.push({ target: 'all', event: 'POWERUP_TRIGGERED', payload: announcement });
    }

    switch (puCard.type) {
      case PowerUpType.DOUBLE_DOWN: {
        player.doubleDownCharges += 1;
        break;
      }

      case PowerUpType.RHYME_TIME: {
        this.rhymeTimeActive = true;
        break;
      }

      case PowerUpType.EMP_JAMMER: {
        this.empRoundsRemaining = GAME_DEFAULTS.EMP_DURATION_ROUNDS;
        break;
      }

      case PowerUpType.HAND_KNOCKOUT: {
        for (const p of this.players.values()) {
          if (p.id === playerId || p.id === this.currentJudgeId || p.isEliminated) {
            continue;
          }
          if (
            p.tinfoilHatRoundsLeft > 0 ||
            p.activeCharacterCard?.type === CharacterCardType.THE_DIPLOMAT
          ) {
            continue;
          }
          if (p.hand.length > 0) {
            const idx = Math.floor(Math.random() * p.hand.length);
            const removed = p.hand.splice(idx, 1);
            this.cardPool.discardWhiteCards(removed);
            events.push({
              target: p.id,
              event: 'HAND_UPDATE',
              payload: this.buildHandUpdate(p),
            });
          }
        }
        break;
      }

      case PowerUpType.CARD_MULLIGAN: {
        this.discardWhiteChoice(player);
        this.cardPool.discardWhiteCards(player.hand);
        player.hand = this.cardPool.drawWhiteCards(this.effectiveHandSize(player));
        break;
      }

      case PowerUpType.TINFOIL_HAT: {
        player.tinfoilHatRoundsLeft = GAME_DEFAULTS.TINFOIL_HAT_DURATION_ROUNDS;
        break;
      }

      case PowerUpType.NUCLEAR_OPTION: {
        // Burn every submission back into the pool, then deal fresh hands and
        // restart the submission phase of the SAME round.
        for (const sub of this.allSubmissions()) {
          this.discardSubmissionCards(sub);
        }
        // The round restarts, so a spent Double Down is refunded.
        for (const sub of this.submissions.values()) {
          if (sub.isDoubleDown) {
            const p = this.players.get(sub.playerId);
            if (p) p.doubleDownCharges += 1;
          }
        }
        this.submissions.clear();
        this.secondAnswers.clear();
        this.auctionWagers.clear();
        for (const p of this.players.values()) {
          if (p.id === this.currentJudgeId || p.isEliminated) continue;
          this.discardWhiteChoice(p);
          this.cardPool.discardWhiteCards(p.hand);
          p.hand = this.cardPool.drawWhiteCards(this.effectiveHandSize(p));
          if (p.id !== playerId) {
            events.push({
              target: p.id,
              event: 'HAND_UPDATE',
              payload: this.buildHandUpdate(p),
            });
          }
        }
        this.phase = GamePhase.SUBMISSION;
        // Tell every client the round restarted (the socket layer also
        // restarts the submission timer when it sees the phase change).
        if (this.currentBlackCard) {
          events.push({ target: 'all', event: 'ROUND_START', payload: this.buildRoundStartPayload() });
        }
        break;
      }

      case PowerUpType.STEAL_YOUR_ANSWER: {
        const target = this.players.get(targetPlayerId!)!;
        if (
          target.tinfoilHatRoundsLeft > 0 ||
          target.activeCharacterCard?.type === CharacterCardType.THE_DIPLOMAT
        ) {
          break; // Blocked by immunity: the card is spent, nothing happens.
        }

        // Swap who owns the two face-down answers. Each answer keeps its ID
        // and its place in the reveal, so even after the cards are shown the
        // judge sees nothing move. Each player keeps their own Double Down stake.
        const thiefSub = this.submissions.get(playerId)!;
        const victimSub = this.submissions.get(target.id)!;
        this.submissions.set(playerId, {
          ...victimSub,
          playerId,
          isDoubleDown: thiefSub.isDoubleDown,
        });
        this.submissions.set(target.id, {
          ...thiefSub,
          playerId: target.id,
          isDoubleDown: victimSub.isDoubleDown,
        });
        break;
      }

      case PowerUpType.XRAY_SPECS: {
        const others = shuffle(
          this.allSubmissions().filter((s) => s.playerId !== playerId),
        ).slice(0, 2);
        events.push({
          target: playerId,
          event: 'XRAY_REVEAL',
          payload: {
            submissions: others.map((s) => ({
              submissionId: s.submissionId,
              whiteCards: s.whiteCards,
            })),
          } satisfies XRayRevealPayload,
        });
        break;
      }

      case PowerUpType.REVERSE_CARD: {
        this.reverseCardActive = true;
        break;
      }

      case PowerUpType.BLACK_MARKET_PASS: {
        // A free side-deck-sized pull. It's a power-up, so it doesn't need the
        // SIDE_DECK mod and doesn't use up the once-per-round side-deck pull.
        this.giveWhiteCards(
          player,
          this.cardPool.drawWhiteCards(GAME_DEFAULTS.SIDE_DECK_DRAW_COUNT),
          events,
        );
        break;
      }

      case PowerUpType.HAND_SHACKLE: {
        // D6: one card fewer for the next 2 rounds, then the hand comes back.
        const target = this.players.get(targetPlayerId!)!;
        if (target.tinfoilHatRoundsLeft > 0) break;
        target.handShackleUntilRound = this.currentRound + GAME_DEFAULTS.HAND_SHACKLE_ROUNDS;
        break;
      }

      case PowerUpType.CONE_OF_SHAME: {
        // D7: the cone (shown to everyone) until the end of next round, and −1 point.
        const target = this.players.get(targetPlayerId!)!;
        if (target.tinfoilHatRoundsLeft > 0) break;
        target.coneRoundsLeft = GAME_DEFAULTS.CONE_OF_SHAME_ROUNDS;
        target.score = Math.max(0, target.score - 1);
        break;
      }

      case PowerUpType.NOPE:
        // Played with playNope(), never activated directly.
        break;
    }

    events.push({
      target: playerId,
      event: 'HAND_UPDATE',
      payload: this.buildHandUpdate(player),
    });

    return events;
  }

  /**
   * Resolves a burn-to-discard choice (either from a 6th power-up overflow
   * or manual power-up discard).
   */
  discardPowerUp(playerId: string, discardedPowerUpId: string): GameEvent[] {
    const player = this.players.get(playerId);
    if (!player) return [];

    if (player.pendingPowerUpOverflow) {
      const overflow = player.pendingPowerUpOverflow;
      if (discardedPowerUpId === overflow.id) {
        // Burned the newly drawn 6th card
        player.pendingPowerUpOverflow = null;
      } else {
        const idx = player.powerUps.findIndex((pu) => pu.id === discardedPowerUpId);
        if (idx === -1) return [];
        player.powerUps.splice(idx, 1, overflow);
        player.pendingPowerUpOverflow = null;
      }
    } else {
      const idx = player.powerUps.findIndex((pu) => pu.id === discardedPowerUpId);
      if (idx === -1) return [];
      player.powerUps.splice(idx, 1);
    }

    return [
      {
        target: playerId,
        event: 'HAND_UPDATE',
        payload: this.buildHandUpdate(player),
      },
    ];
  }

  /**
   * Attempts a luck-based Power-Up pull from the communal deck.
   * Respects the 5-slot cap and triggers POWERUP_LIMIT_EXCEEDED if full.
   */
  tryPullPowerUpFromDeck(
    player: InternalPlayer,
    events: GameEvent[],
    forceDraw: boolean = false,
  ): PowerUpCard | null {
    if (!this.hasMod(GameMod.POWERUPS)) return null;
    if (this.empRoundsRemaining > 0) return null;
    // One keep/burn decision at a time: never overwrite a pending 6th card.
    if (player.pendingPowerUpOverflow) return null;
    if (!forceDraw && Math.random() >= GAME_DEFAULTS.POWERUP_DRAW_PROBABILITY) {
      return null;
    }

    const drawn = drawRandomPowerUp(this.settings.enabledPowerUpGroups);
    if (player.powerUps.length < GAME_DEFAULTS.MAX_POWERUPS) {
      player.powerUps.push(drawn);
    } else {
      player.pendingPowerUpOverflow = drawn;
      events.push({
        target: player.id,
        event: 'POWERUP_LIMIT_EXCEEDED',
        payload: {
          newPowerUp: drawn,
          currentPowerUps: [...player.powerUps],
        } satisfies PowerUpLimitExceededPayload,
      });
    }
    return drawn;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // AUCTION WAGER (The Auction mod)
  // ═══════════════════════════════════════════════════════════════════════════

  placeAuctionWager(playerId: string, wager: number): GameEvent[] {
    if (!this.hasMod(GameMod.THE_AUCTION)) return [];
    if (this.phase !== GamePhase.INTERCEPTION) return [];

    const player = this.players.get(playerId);
    if (!player || player.isEliminated) return [];
    if (playerId === this.currentJudgeId) return [];

    if (typeof wager !== 'number' || !Number.isFinite(wager)) return [];
    const clampedWager = Math.min(
      Math.max(0, Math.floor(wager)),
      GAME_DEFAULTS.AUCTION_MAX_WAGER,
      player.score,
    );

    this.auctionWagers.set(playerId, clampedWager);
    return [];
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════════════════════

  /** Returns all connected players. */
  getActivePlayers(): InternalPlayer[] {
    return Array.from(this.players.values()).filter(
      (p) => p.status === PlayerStatus.CONNECTED,
    );
  }

  /** Returns connected players who are NOT eliminated in Last Man Standing. */
  getParticipatingPlayers(): InternalPlayer[] {
    return this.getActivePlayers().filter((p) => !p.isEliminated);
  }

  /**
   * Returns a submission's white cards to the discard pile. Wild cards get
   * their placeholder text back, so a typed Blank answer doesn't come back
   * in someone else's hand.
   */
  private discardSubmissionCards(sub: Submission): void {
    this.cardPool.discardWhiteCards(this.restoreWildCards(sub.whiteCards));
  }

  /** Gives wild cards their placeholder text back (drops typed / copied answers). */
  private restoreWildCards(cards: WhiteCard[]): WhiteCard[] {
    return cards.map((c) =>
      c.wildType === 'BLANK'
        ? { ...c, text: 'Blank White Card — Write your own answer' }
        : c.wildType === 'IMPERSONATE'
          ? { ...c, text: 'Impersonate Card — Copy another player’s answer' }
          : c,
    );
  }

  /** Every answer in play this round, including Double Down second answers. */
  allSubmissions(): Submission[] {
    return [...this.submissions.values(), ...this.secondAnswers.values()];
  }

  /** Current round info, used for ROUND_START broadcasts and resends. */
  private buildRoundStartPayload(): RoundStartPayload {
    return {
      roundNumber: this.currentRound,
      totalRounds: this.settings.maxRounds,
      judgePlayerId: this.currentJudgeId ?? '',
      blackCard: this.currentBlackCard!,
      activePlotTwist: this.activePlotTwist,
      activeEventCard: this.activeEventCard,
      // Villain Mode persona is secret: only the judge gets it (via HAND_UPDATE).
      judgeCharacterCard: this.hasMod(GameMod.VILLAIN_MODE) ? null : this.judgeCharacterCard,
      powerupsDisabledRoundsLeft: this.empRoundsRemaining,
    };
  }

  /**
   * Checks a targeted power-up's target BEFORE the card is consumed, so a
   * mis-tap (no target, yourself, the judge, a player who isn't here) costs
   * nothing. Immunity (Tinfoil Hat / Diplomat) is NOT checked here: hitting
   * an immune player still uses up the card, which is the counterplay.
   */
  private isValidPowerUpTarget(
    type: PowerUpType,
    playerId: string,
    targetPlayerId: string | undefined,
  ): boolean {
    const needsOpponent =
      type === PowerUpType.STEAL_YOUR_ANSWER ||
      type === PowerUpType.HAND_SHACKLE ||
      type === PowerUpType.CONE_OF_SHAME;
    if (needsOpponent) {
      if (!targetPlayerId || targetPlayerId === playerId) return false;
      const target = this.players.get(targetPlayerId);
      if (!target || target.isEliminated) return false;
    }
    if (type === PowerUpType.STEAL_YOUR_ANSWER) {
      // Both sides need a face-down submission to swap.
      return this.submissions.has(targetPlayerId!) && this.submissions.has(playerId);
    }
    if (type === PowerUpType.BLACK_MARKET_PASS) {
      // Don't burn the pass on a full hand (it would give nothing).
      const player = this.players.get(playerId);
      return Boolean(player && player.hand.length < this.maxWhiteCards());
    }
    if (type === PowerUpType.XRAY_SPECS) {
      return this.allSubmissions().some((s) => s.playerId !== playerId);
    }
    return true;
  }

  private findSubmission(submissionId: string): Submission | undefined {
    for (const sub of this.allSubmissions()) {
      if (sub.submissionId === submissionId) return sub;
    }
    return undefined;
  }

  hasMod(mod: GameMod): boolean {
    return this.settings.activeMods.includes(mod);
  }

  private isValidPowerUpTiming(timing: string): boolean {
    const inRound: GamePhase[] = [
      GamePhase.PROMPT_CHOICE,
      GamePhase.SUBMISSION,
      GamePhase.INTERCEPTION,
      GamePhase.DELIBERATION,
      GamePhase.DEBATE,
      GamePhase.VERDICT_AND_VETO,
    ];
    if (timing === 'ANY' || timing === 'INSTANT' || timing === 'PASSIVE') {
      return inRound.includes(this.phase);
    }
    const phaseTimingMap: Record<string, GamePhase[]> = {
      // D4: Steal can be played any time before the judge picks a winner.
      BEFORE_VERDICT: [GamePhase.SUBMISSION, GamePhase.INTERCEPTION, GamePhase.DELIBERATION],
      ROUND_INIT: [GamePhase.ROUND_INIT, GamePhase.PROMPT_REVEAL, GamePhase.SUBMISSION],
      SUBMISSION: [GamePhase.SUBMISSION],
      INTERCEPTION: [GamePhase.INTERCEPTION],
      POST_JUDGING: [GamePhase.VERDICT_AND_VETO],
    };
    const validPhases = phaseTimingMap[timing];
    return Boolean(validPhases && validPhases.includes(this.phase));
  }

  /** Replenishes white cards to `handSize` and rolls communal power-up pull if needed. */
  /** Hand size this round: one smaller while Hand Shackled (D6), never below the minimum. */
  effectiveHandSize(player: InternalPlayer): number {
    return player.handShackleUntilRound > 0 && this.currentRound <= player.handShackleUntilRound
      ? Math.max(GAME_DEFAULTS.MIN_HAND_SIZE, player.handSize - 1)
      : player.handSize;
  }

  private replenishHand(player: InternalPlayer, events: GameEvent[]): void {
    const deficit = this.effectiveHandSize(player) - player.hand.length;
    if (deficit > 0) {
      const newCards = this.cardPool.drawWhiteCards(deficit);
      player.hand.push(...newCards);
      // Pulling fresh cards from the communal deck can yield a power-up when POWERUPS mod is on
      this.tryPullPowerUpFromDeck(player, events);
    }
  }

  private buildHandUpdate(player: InternalPlayer): HandUpdatePayload {
    return {
      whiteCards: player.hand,
      powerUps: player.powerUps,
      doubleDownCharges:
        player.doubleDownCharges + (player.gamblerBonusThisRound ? 1 : 0),
      assignedCharacterCard: player.activeCharacterCard,
      sideDeckDrawAvailable: this.canSideDeckDraw(player),
      pendingWhiteChoice: player.pendingWhiteChoice,
      pendingPowerUp: player.pendingPowerUpOverflow,
    };
  }

  /**
   * Protocol v2: everything `playerId` may see right now. Hidden information
   * (other hands, who submitted what before the verdict, the Villain persona,
   * the room password) is never included.
   */
  buildSnapshot(playerId: string, now: number = Date.now()): GameStateSnapshot {
    const me = this.players.get(playerId);
    if (!me) throw new Error(`No player ${playerId} in room ${this.roomCode}`);
    const inRound = this.phase !== GamePhase.LOBBY && this.phase !== GamePhase.GAME_OVER;
    return {
      ...this.buildPublicView(now),
      reaction: this.reactionViewFor(me.id),
      you: {
        playerId: me.id,
        isHost: me.isHost,
        isJudge: inRound && me.id === this.currentJudgeId,
        isSpectating: me.status === PlayerStatus.SPECTATING || me.isEliminated,
        hasSubmitted: this.submissions.has(me.id),
        accusedPlayerId: this.accusations.get(me.id) ?? null,
        hand: this.buildHandUpdate(me),
      },
    };
  }

  /**
   * TV / host screen (M8): the public table. Public NOPE! windows are shown;
   * targeted ones (e.g. a secret Steal) are not.
   */
  buildTableSnapshot(now: number = Date.now()): TableSnapshot {
    const r = this.pendingReaction;
    return {
      ...this.buildPublicView(now),
      reaction:
        r && r.kind === 'PUBLIC'
          ? { powerUpType: r.card.type, endsAt: r.endsAt, cancelled: r.nopes.length % 2 === 1 }
          : null,
    };
  }

  /** Everything any player may see (shared by player and table snapshots). */
  private buildPublicView(now: number): Omit<GameStateSnapshot, 'you' | 'reaction'> {
    const revealPhases: GamePhase[] = [
      GamePhase.DELIBERATION,
      GamePhase.VERDICT_AND_VETO,
      GamePhase.SCORE_AND_DECAY,
      GamePhase.ROUND_RESULTS,
    ];
    const revealedSubmissions =
      revealPhases.includes(this.phase) && this.revealOrder.length > 0
        ? this.revealOrder
            .map((id) => this.findSubmission(id))
            .filter((s): s is Submission => Boolean(s))
            .map((s) => ({ submissionId: s.submissionId, whiteCards: s.whiteCards }))
        : null;

    const inRound = this.phase !== GamePhase.LOBBY && this.phase !== GamePhase.GAME_OVER;
    const roundInfo = inRound && this.currentBlackCard ? this.buildRoundStartPayload() : null;

    return {
      version: 2,
      serverTime: now,
      roomCode: this.roomCode,
      phase: this.phase,
      phaseEndsAt: this.phaseEndsAt,
      round: this.currentRound,
      totalRounds: this.settings.maxRounds,
      hostPlayerId: Array.from(this.players.values()).find((p) => p.isHost)?.id ?? null,
      judgePlayerId: inRound ? this.currentJudgeId : null,
      settings: { ...this.publicSettings(), hasPassword: Boolean(this.settings.password) },
      players: this.getPublicPlayerList(),
      blackCard: roundInfo?.blackCard ?? null,
      activePlotTwist: roundInfo?.activePlotTwist ?? null,
      activeEventCard: roundInfo?.activeEventCard ?? null,
      judgeCharacterCard: roundInfo?.judgeCharacterCard ?? null,
      powerupsDisabledRoundsLeft: this.empRoundsRemaining,
      submittedPlayerIds: inRound ? Array.from(this.submissions.keys()) : [],
      revealedSubmissions,
      defenseFinalistIds: this.defenseFinalistIds,
      vetoWindow:
        this.phase === GamePhase.VERDICT_AND_VETO && this.vetoWindow
          ? { ...this.vetoWindow, votesCast: this.vetoVotes.size }
          : null,
      lastRoundResult: this.phase === GamePhase.ROUND_RESULTS ? this.lastRoundResult : null,
      rhymeTimeActive: inRound && this.rhymeTimeActive,
      promptChoice:
        this.phase === GamePhase.PROMPT_CHOICE && this.promptOptions && this.promptChooserId
          ? { chooserId: this.promptChooserId, options: this.promptOptions }
          : null,
      finalBoss: this.finalBoss
        ? { bossId: this.finalBoss.bossId, challengerIds: [...this.finalBoss.challengerIds] }
        : null,
      debate:
        this.phase === GamePhase.DEBATE && this.debateSubmissionId
          ? { submissionId: this.debateSubmissionId }
          : null,
      finalScores: this.phase === GamePhase.GAME_OVER ? this.finalScores : null,
    };
  }

  toPublicPlayer(p: InternalPlayer): Player {
    return {
      id: p.id,
      name: p.name,
      avatarId: p.avatarId,
      score: p.score,
      status: p.status,
      isHost: p.isHost,
      isJudge: p.isJudge ?? false,
      consecutiveLosses: p.consecutiveLosses,
      handSize: this.effectiveHandSize(p),
      strikes: p.strikes,
      isEliminated: p.isEliminated,
      hasCone: p.coneRoundsLeft > 0,
      winStreak: p.winStreak,
      activeCharacterCard:
        p.activeCharacterCard && !p.activeCharacterCard.isSecret
          ? p.activeCharacterCard
          : null,
    };
  }

  getPublicPlayerList(): Player[] {
    return Array.from(this.players.values()).map((p) => this.toPublicPlayer(p));
  }

  getRoomInfo(): RoomInfo {
    return {
      roomCode: this.roomCode,
      hostPlayerId:
        Array.from(this.players.values()).find((p) => p.isHost)?.id ?? '',
      settings: this.publicSettings(),
      players: this.getPublicPlayerList(),
      phase: this.phase,
      currentRound: this.currentRound,
    };
  }
}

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

import {
  GamePhase,
  GameMod,
  PlotTwistType,
  PlayerStatus,
  PowerUpType,
  EventCardType,
  CharacterCardType,
  GAME_DEFAULTS,
  getStartingPowerUpCount,
  POWERUP_REGISTRY,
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
} from '@ras/shared';
import {
  CardPool,
  uid,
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
  pendingPowerUpOverflow: PowerUpCard | null;

  // Per-player tracking
  consecutiveLosses: number;
  handSize: number;
  strikes: number;
  isEliminated: boolean;

  // Character / Role assignment
  activeCharacterCard: CharacterCard | null;

  // Passive effect tracking
  tinfoilHatRoundsLeft: number;

  // Reconnection
  sessionToken: string;
}

// ─── Room Configuration ──────────────────────────────────────────────────────

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // No I/O/0/1 for readability
  let code = '';
  for (let i = 0; i < GAME_DEFAULTS.ROOM_CODE_LENGTH; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

function defaultSettings(): RoomSettings {
  return {
    maxRounds: 10,
    maxPlayers: GAME_DEFAULTS.MAX_PLAYERS,
    turnTimerSeconds: GAME_DEFAULTS.DEFAULT_TURN_TIMER,
    defenseTimerSeconds: GAME_DEFAULTS.DEFAULT_DEFENSE_TIMER,
    handSize: GAME_DEFAULTS.HAND_SIZE,
    activeMods: [], // Strictly Vanilla CAH by default!
    enabledPowerUpGroups: ['MODIFIER', 'CHAOS', 'PUNISHMENT'],
    selectedDeckIds: [],
    visibility: 'PUBLIC' as any,
    password: undefined,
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
  submissions: Map<string, Submission> = new Map(); // playerId → Submission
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
  private worstSubmissionId: string | null = null;
  private reverseCardActive: boolean = false;

  // ── Defense Attorney state ───────────────────────────────────────────────
  private defenseFinalistIds: [string, string] | null = null;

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
    const merged = {
      ...defaultSettings(),
      ...settingsOverride,
      activeMods: [...(settingsOverride?.activeMods ?? [])],
    };
    this.settings = {
      ...merged,
      maxRounds: Math.max(1, Math.floor(merged.maxRounds)),
      maxPlayers: Math.max(GAME_DEFAULTS.MIN_PLAYERS, Math.floor(merged.maxPlayers)),
      handSize: Math.max(GAME_DEFAULTS.MIN_HAND_SIZE, Math.floor(merged.handSize)),
      turnTimerSeconds: Math.max(5, Math.floor(merged.turnTimerSeconds)),
      defenseTimerSeconds: Math.max(5, Math.floor(merged.defenseTimerSeconds)),
    };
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
    const sessionToken = uid('sess');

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
      consecutiveLosses: 0,
      handSize: this.settings.handSize,
      strikes: 0,
      isEliminated: false,
      activeCharacterCard: null,
      tinfoilHatRoundsLeft: 0,
      sessionToken,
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
        roomSettings: this.settings,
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
   */
  disconnectPlayer(playerId: string): GameEvent[] {
    const player = this.players.get(playerId);
    if (!player) return [];

    player.status = PlayerStatus.DISCONNECTED;

    const events: GameEvent[] = [];
    let newHostId: string | undefined;

    if (player.isHost) {
      player.isHost = false;
      const nextHost = this.getActivePlayers()[0];
      if (nextHost) {
        nextHost.isHost = true;
        newHostId = nextHost.id;
      }
    }

    events.push({
      target: 'all',
      event: 'PLAYER_LEFT',
      payload: {
        playerId,
        reason: 'disconnected',
        newHostId,
      },
    });

    if (this.phase === GamePhase.SUBMISSION) {
      const remainingParticipating = this.getParticipatingPlayers();
      if (remainingParticipating.length < 2) {
        events.push(...this.endGame());
        return events;
      }

      // If the active judge disconnected during SUBMISSION, rotate judge safely
      if (playerId === this.currentJudgeId) {
        player.isJudge = false;
        const candidate =
          remainingParticipating.find((p) => !this.submissions.has(p.id)) ??
          remainingParticipating[0];
        if (candidate) {
          this.currentJudgeId = candidate.id;
          candidate.isJudge = true;
          // If candidate had already submitted, return their cards so they judge fairly
          const candidateSub = this.submissions.get(candidate.id);
          if (candidateSub) {
            this.submissions.delete(candidate.id);
            candidate.hand.push(...candidateSub.whiteCards);
            events.push({
              target: candidate.id,
              event: 'HAND_UPDATE',
              payload: this.buildHandUpdate(candidate),
            });
          }
          if (this.currentBlackCard) {
            events.push({
              target: 'all',
              event: 'ROUND_START',
              payload: {
                roundNumber: this.currentRound,
                totalRounds: this.settings.maxRounds,
                judgePlayerId: this.currentJudgeId,
                blackCard: this.currentBlackCard,
                activePlotTwist: this.activePlotTwist,
                activeEventCard: this.activeEventCard,
                judgeCharacterCard: this.judgeCharacterCard,
                powerupsDisabledRoundsLeft: this.empRoundsRemaining,
              } satisfies RoundStartPayload,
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
  ): { player: InternalPlayer; events: GameEvent[] } | null {
    const player = Array.from(this.players.values()).find(
      (p) => p.sessionToken === reconnectToken,
    );
    if (!player) return null;

    player.socketId = socketId;

    const events: GameEvent[] = [];

    if (this.phase === GamePhase.LOBBY) {
      player.status = PlayerStatus.CONNECTED;
    } else {
      player.status = PlayerStatus.SPECTATING;
    }

    // Ensure room has a host if none is active
    if (!Array.from(this.players.values()).some((p) => p.isHost && p.status !== PlayerStatus.DISCONNECTED)) {
      for (const p of this.players.values()) p.isHost = false;
      player.isHost = true;
    }

    events.push({
      target: player.id,
      event: 'ROOM_JOINED',
      payload: {
        playerId: player.id,
        sessionToken: player.sessionToken,
        isHost: player.isHost,
        roomSettings: this.settings,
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
          payload: {
            roundNumber: this.currentRound,
            totalRounds: this.settings.maxRounds,
            judgePlayerId: this.currentJudgeId ?? '',
            blackCard: this.currentBlackCard,
            activePlotTwist: this.activePlotTwist,
            activeEventCard: this.activeEventCard,
            judgeCharacterCard: this.judgeCharacterCard,
            powerupsDisabledRoundsLeft: this.empRoundsRemaining,
          } satisfies RoundStartPayload,
        });
      }

      events.push({
        target: 'all',
        event: 'PLAYER_RECONNECTED',
        payload: {
          playerId: player.id,
          playerName: player.name,
          status: 'SPECTATING_UNTIL_NEXT_ROUND',
        },
      });
    } else {
      events.push({
        target: `all-except:${player.id}`,
        event: 'PLAYER_JOINED',
        payload: { player: this.toPublicPlayer(player) },
      });
    }

    return { player, events };
  }

  /**
   * Removes a player from the room. Returns events to emit.
   */
  removePlayer(playerId: string): GameEvent[] {
    const player = this.players.get(playerId);
    if (!player) return [];

    this.players.delete(playerId);

    const events: GameEvent[] = [];
    let newHostId: string | undefined;

    if (player.isHost && this.players.size > 0) {
      const nextHost = this.players.values().next().value!;
      nextHost.isHost = true;
      newHostId = nextHost.id;
    }

    events.push({
      target: 'all',
      event: 'PLAYER_LEFT',
      payload: {
        playerId,
        reason: 'left',
        newHostId,
      },
    });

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
    this.submissions.clear();
    this.vetoVotes.clear();
    this.auctionWagers.clear();
    this.judgeFirstPickId = null;
    this.judgeSecondPickId = null;
    this.worstSubmissionId = null;
    this.reverseCardActive = false;
    this.defenseFinalistIds = null;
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
    }

    if (
      this.hasMod(GameMod.THE_FINAL_BOSS) &&
      this.currentRound === this.settings.maxRounds
    ) {
      const leader = [...activeNonEliminated].sort((a, b) => b.score - a.score)[0];
      this.currentJudgeId = leader?.id ?? null;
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
    }

    // ── Character Cards (Judge Persona + Player Roles) ───────────────────
    if (this.hasMod(GameMod.VILLAIN_MODE) || this.hasMod(GameMod.CHARACTER_CARDS)) {
      this.judgeCharacterCard = drawRandomCharacterCard('JUDGE');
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
        if (roleCard.type === CharacterCardType.THE_GAMBLER) {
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

    // ── Draw Black Card ──────────────────────────────────────────────────
    this.currentBlackCard = this.cardPool.drawBlackCard();
    if (!this.currentBlackCard) {
      return this.endGame();
    }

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
      for (const p of nonJudges) {
        p.hand.push(...this.cardPool.drawWhiteCards(2));
      }
    }

    // ── Transition to PROMPT_REVEAL ──────────────────────────────────────
    this.phase = GamePhase.PROMPT_REVEAL;

    const roundStartPayload: RoundStartPayload = {
      roundNumber: this.currentRound,
      totalRounds: this.settings.maxRounds,
      judgePlayerId: this.currentJudgeId ?? '',
      blackCard: this.currentBlackCard,
      activePlotTwist: this.activePlotTwist,
      activeEventCard: this.activeEventCard,
      judgeCharacterCard: this.judgeCharacterCard,
      powerupsDisabledRoundsLeft: this.empRoundsRemaining,
    };

    events.push({
      target: 'all',
      event: 'ROUND_START',
      payload: roundStartPayload,
    });

    // ── Send private hand updates ────────────────────────────────────────
    for (const p of this.players.values()) {
      if (p.status !== PlayerStatus.CONNECTED || p.isEliminated) continue;
      events.push({
        target: p.id,
        event: 'HAND_UPDATE',
        payload: this.buildHandUpdate(p),
      });
    }

    // ── Transition to SUBMISSION phase ───────────────────────────────────
    this.phase = GamePhase.SUBMISSION;

    return events;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PHASE 3: SUBMISSION
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Processes a player's card submission (including Wild Card validation and
   * Double Down eligibility).
   */
  submitCards(
    playerId: string,
    whiteCardIds: string[],
    isDoubleDown: boolean = false,
    wildOverrides: WildCardOverride[] = [],
  ): GameEvent[] {
    if (this.phase !== GamePhase.SUBMISSION) return [];

    const player = this.players.get(playerId);
    if (!player || player.isEliminated) return [];
    if (playerId === this.currentJudgeId) return [];
    if (this.submissions.has(playerId)) return [];

    // Validate pick count matches the black card's requirement
    const requiredPicks = this.currentBlackCard?.pickCount ?? 1;
    if (whiteCardIds.length !== requiredPicks) return [];

    // Ensure no duplicate card IDs in a single submission
    if (new Set(whiteCardIds).size !== whiteCardIds.length) return [];

    // Validate submitted card IDs exist in hand + resolve BLANK Wild Cards
    const submittedCards: WhiteCard[] = [];
    const storedOverrides: WildCardOverride[] = [];

    for (const cardId of whiteCardIds) {
      const card = player.hand.find((c) => c.id === cardId);
      if (!card) return [];

      if (card.wildType === 'BLANK') {
        const override = wildOverrides.find((o) => o.cardId === cardId);
        const customText = override?.customText?.trim();
        if (!customText) return []; // Blank card requires non-empty custom text
        submittedCards.push({
          ...card,
          text: customText.slice(0, 180),
        });
        storedOverrides.push({ cardId, customText: customText.slice(0, 180) });
      } else if (card.wildType === 'IMPERSONATE') {
        const override = wildOverrides.find((o) => o.cardId === cardId);
        const targetId = override?.targetPlayerId;
        const target = targetId ? this.players.get(targetId) : undefined;
        if (
          !target ||
          target.id === playerId ||
          target.id === this.currentJudgeId ||
          target.isEliminated ||
          target.status !== PlayerStatus.CONNECTED
        ) {
          return []; // Impersonate requires a valid non-judge opponent
        }
        submittedCards.push({ ...card });
        storedOverrides.push({ cardId, targetPlayerId: targetId });
      } else {
        submittedCards.push(card);
      }
    }

    const events: GameEvent[] = [];

    // ── Double Down validation & consumption ─────────────────────────────
    // Available if:
    //   1) Player has remaining default charges (from THE_DOUBLE_DOWN / Gambler / activated card), OR
    //   2) POWERUPS is active (and not EMP locked) and player holds a DOUBLE_DOWN power-up card.
    if (isDoubleDown) {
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
    player.hand = player.hand.filter((c) => !whiteCardIds.includes(c.id));

    // Create submission record
    const submission: Submission = {
      submissionId: uid('sub'),
      playerId,
      whiteCards: submittedCards,
      isDoubleDown,
      ...(storedOverrides.length > 0 ? { wildOverrides: storedOverrides } : {}),
    };
    this.submissions.set(playerId, submission);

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
   * Side-deck pull: player pays 1 point for 2 extra cards from the communal deck.
   * When GameMod.POWERUPS is active, pulling from the deck also carries a
   * luck-based chance of drawing a Power-Up card.
   */
  sideDeckDraw(playerId: string): GameEvent[] {
    if (this.phase !== GamePhase.SUBMISSION) return [];

    const player = this.players.get(playerId);
    if (!player || player.isEliminated) return [];
    if (player.score < GAME_DEFAULTS.SIDE_DECK_COST) return [];
    if (playerId === this.currentJudgeId) return [];

    player.score -= GAME_DEFAULTS.SIDE_DECK_COST;

    const extraCards = this.cardPool.drawWhiteCards(GAME_DEFAULTS.SIDE_DECK_DRAW_COUNT);
    player.hand.push(...extraCards);

    const events: GameEvent[] = [];
    this.tryPullPowerUpFromDeck(player, events);

    events.push({
      target: playerId,
      event: 'HAND_UPDATE',
      payload: this.buildHandUpdate(player),
    });

    return events;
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

    // Resolve any IMPERSONATE Wild Cards using target players' final submissions
    for (const sub of this.submissions.values()) {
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

    const submissionsList = Array.from(this.submissions.values());
    shuffle(submissionsList);

    const revealPayload: CardsRevealedPayload = {
      submissions: submissionsList.map((s) => ({
        submissionId: s.submissionId,
        whiteCards: s.whiteCards,
        isDoubleDown: s.isDoubleDown,
      })),
    };

    return [{ target: 'all', event: 'CARDS_REVEALED', payload: revealPayload }];
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PHASE 5 & 6: DELIBERATION, VERDICT & VETO
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Optional judge action for Last Man Standing / The Traitor: marks the worst
   * answer of the round.
   */
  judgeMarkWorst(submissionId: string): GameEvent[] {
    if (
      this.phase !== GamePhase.DELIBERATION &&
      this.phase !== GamePhase.VERDICT_AND_VETO
    ) {
      return [];
    }
    const sub = this.findSubmission(submissionId);
    if (!sub) return [];
    this.worstSubmissionId = submissionId;
    return [];
  }

  /**
   * Judge picks the winning submission.
   */
  judgePickWinner(
    submissionId: string,
    secondPlaceSubmissionId?: string,
    autoResolve?: boolean,
  ): GameEvent[] {
    if (
      this.phase !== GamePhase.DELIBERATION &&
      this.phase !== GamePhase.VERDICT_AND_VETO
    ) {
      return [];
    }

    const winningSub = this.findSubmission(submissionId);
    if (!winningSub) return [];

    this.judgeFirstPickId = submissionId;
    if (secondPlaceSubmissionId && this.findSubmission(secondPlaceSubmissionId)) {
      this.judgeSecondPickId = secondPlaceSubmissionId;
    } else if (this.defenseFinalistIds) {
      this.judgeSecondPickId =
        this.defenseFinalistIds.find((id) => id !== submissionId) || null;
    } else {
      const otherSub = Array.from(this.submissions.values()).find(
        (s) => s.submissionId !== submissionId,
      );
      this.judgeSecondPickId = otherSub ? otherSub.submissionId : null;
    }

    this.phase = GamePhase.VERDICT_AND_VETO;

    const events: GameEvent[] = [];

    const hasReverseCard =
      this.hasMod(GameMod.POWERUPS) &&
      Array.from(this.players.values()).some((p) =>
        p.powerUps.some((pu) => pu.type === PowerUpType.REVERSE_CARD),
      );

    const shouldAutoResolve =
      autoResolve ?? (!this.hasMod(GameMod.PEOPLES_COURT) && !hasReverseCard);

    if (!shouldAutoResolve) {
      if (this.hasMod(GameMod.PEOPLES_COURT)) {
        const nonJudgePlayers = this.getParticipatingPlayers().filter(
          (p) => p.id !== this.currentJudgeId,
        );
        const requiredVotes = Math.ceil(
          nonJudgePlayers.length * GAME_DEFAULTS.PEOPLES_COURT_THRESHOLD,
        );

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
   * Processes a People's Court veto vote.
   * Note: THE_HECKLER Character Card counts as 2 votes!
   */
  castVetoVote(playerId: string, voteToOverrule: boolean): GameEvent[] {
    if (this.phase !== GamePhase.VERDICT_AND_VETO) return [];
    if (playerId === this.currentJudgeId) return [];
    if (this.vetoVotes.has(playerId)) return [];

    this.vetoVotes.set(playerId, voteToOverrule);
    return [];
  }

  /**
   * Applies the Reverse Card effect (swaps 1st and 2nd place).
   */
  applyReverseCard(activatingPlayerId: string): GameEvent[] {
    if (this.phase !== GamePhase.VERDICT_AND_VETO) return [];

    this.reverseCardActive = true;

    const def = POWERUP_REGISTRY[PowerUpType.REVERSE_CARD];
    return [
      {
        target: 'all',
        event: 'POWERUP_TRIGGERED',
        payload: {
          powerUpId: uid('pu_rev'),
          powerUpType: PowerUpType.REVERSE_CARD,
          activatedByPlayerId: activatingPlayerId,
          animationCue: def.animationCue,
          audioCue: def.audioCue,
        } satisfies PowerUpTriggeredPayload,
      },
    ];
  }

  /**
   * Finalises the round winner after all veto/reverse effects are resolved.
   */
  resolveVerdict(): GameEvent[] {
    this.phase = GamePhase.SCORE_AND_DECAY;

    let winningSubmissionId = this.judgeFirstPickId!;

    // ── People's Court veto check ────────────────────────────────────────
    if (this.hasMod(GameMod.PEOPLES_COURT) && this.vetoVotes.size > 0) {
      let vetoCount = 0;
      for (const [pid, voted] of this.vetoVotes) {
        if (!voted) continue;
        const p = this.players.get(pid);
        const weight =
          p?.activeCharacterCard?.type === CharacterCardType.THE_HECKLER ? 2 : 1;
        vetoCount += weight;
      }

      const nonJudgePlayers = this.getParticipatingPlayers().filter(
        (p) => p.id !== this.currentJudgeId,
      );
      const threshold = Math.ceil(
        nonJudgePlayers.length * GAME_DEFAULTS.PEOPLES_COURT_THRESHOLD,
      );

      if (vetoCount >= threshold) {
        const otherSubs = Array.from(this.submissions.values()).filter(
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
        const otherSubs = Array.from(this.submissions.values()).filter(
          (s) => s.submissionId !== winningSubmissionId,
        );
        if (otherSubs.length > 0) {
          winningSubmissionId = otherSubs[0].submissionId;
        }
      }
    }

    const winningSub = this.findSubmission(winningSubmissionId);
    if (!winningSub) {
      const firstSub = this.submissions.values().next().value;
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
    let pointsAwarded = 1;
    if (winningSub.isDoubleDown) {
      pointsAwarded = 2;
    }
    if (this.activeEventCard?.type === EventCardType.DOUBLE_JEOPARDY) {
      pointsAwarded += 1;
    }

    winner.score += pointsAwarded;
    winner.consecutiveLosses = 0;

    // ── Double Down penalty for non-winners who doubled down ─────────────
    for (const sub of this.submissions.values()) {
      if (sub.submissionId === winningSub.submissionId) continue;
      if (sub.isDoubleDown) {
        const loser = this.players.get(sub.playerId);
        if (loser) {
          loser.score = Math.max(0, loser.score - 1);
        }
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

    // ── Last Man Standing strike assignment ──────────────────────────────
    if (this.hasMod(GameMod.LAST_MAN_STANDING) && this.worstSubmissionId) {
      const worstSub = this.findSubmission(this.worstSubmissionId);
      if (worstSub && worstSub.submissionId !== winningSub.submissionId) {
        const worstPlayer = this.players.get(worstSub.playerId);
        if (worstPlayer) {
          worstPlayer.strikes += 1;
          if (worstPlayer.strikes >= GAME_DEFAULTS.LAST_MAN_STANDING_MAX_STRIKES) {
            worstPlayer.isEliminated = true;
            worstPlayer.status = PlayerStatus.SPECTATING;
          }
        }
      }
    }

    // ── The Traitor bonus point ──────────────────────────────────────────
    if (this.hasMod(GameMod.THE_TRAITOR) && this.traitorId) {
      const traitor = this.players.get(this.traitorId);
      const traitorWonRound = winningSub.playerId === this.traitorId;
      const judgePickedWorst =
        this.worstSubmissionId !== null &&
        this.worstSubmissionId === winningSub.submissionId;
      const traitorMarkedWorst =
        this.worstSubmissionId !== null &&
        this.findSubmission(this.worstSubmissionId)?.playerId === this.traitorId;

      if (traitor && !traitorWonRound && (judgePickedWorst || traitorMarkedWorst)) {
        traitor.score += 1;
      }
    }

    // ── Consecutive loss tracking & Survival Mode ────────────────────────
    for (const p of this.players.values()) {
      if (p.id === this.currentJudgeId || p.isEliminated) continue;
      if (p.id === winningSub.playerId) continue;

      p.consecutiveLosses++;

      if (
        this.hasMod(GameMod.SURVIVAL_MODE) &&
        p.consecutiveLosses >= GAME_DEFAULTS.SURVIVAL_MODE_LOSS_STREAK
      ) {
        p.handSize = Math.max(GAME_DEFAULTS.MIN_HAND_SIZE, p.handSize - 1);
        p.consecutiveLosses = 0;
      }
    }

    // ── Discard submitted white cards & black card back to pool ──────────
    for (const sub of this.submissions.values()) {
      // Only discard non-BLANK cards (or restore BLANK wild card shell back into pool)
      const toDiscard = sub.whiteCards.map((c) =>
        c.wildType === 'BLANK'
          ? { ...c, text: 'Blank White Card — Write your own answer' }
          : c.wildType === 'IMPERSONATE'
            ? { ...c, text: 'Impersonate Card — Copy another player’s answer' }
            : c,
      );
      this.cardPool.discardWhiteCards(toDiscard);
    }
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
      winnerPlayerId: winner.id,
      winnerName: winner.name,
      winningSubmission: winningSub,
      scores,
      animationCue: 'VICTORY_STAMP',
      audioCue: 'SFX_CROWD_CHEER',
    };

    events.push({ target: 'all', event: 'ROUND_END', payload: roundEndPayload });

    // ── Start next round (replenishes hands + possibly pulls powerups) ───
    events.push(...this.startNextRound());

    return events;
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

    return [{ target: 'all', event: 'GAME_OVER', payload }];
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // POWER-UP ACTIVATION & OVERFLOW DISCARD (Only when POWERUPS mod is enabled)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Attempts to activate a power-up from a player's inventory.
   */
  activatePowerUp(
    playerId: string,
    powerUpId: string,
    targetPlayerId?: string,
  ): GameEvent[] {
    if (!this.hasMod(GameMod.POWERUPS)) return [];
    if (this.empRoundsRemaining > 0) return [];

    const player = this.players.get(playerId);
    if (!player || player.isEliminated) return [];

    const puIndex = player.powerUps.findIndex((pu) => pu.id === powerUpId);
    if (puIndex === -1) return [];
    const puCard = player.powerUps[puIndex];
    const puDef = POWERUP_REGISTRY[puCard.type];

    if (!this.isValidPowerUpTiming(puDef.timing)) return [];

    // Remove from inventory
    player.powerUps.splice(puIndex, 1);

    const events: GameEvent[] = [];

    events.push({
      target: 'all',
      event: 'POWERUP_TRIGGERED',
      payload: {
        powerUpId: puCard.id,
        powerUpType: puCard.type,
        activatedByPlayerId: playerId,
        targetPlayerId,
        animationCue: puDef.animationCue,
        audioCue: puDef.audioCue,
      } satisfies PowerUpTriggeredPayload,
    });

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
        this.cardPool.discardWhiteCards(player.hand);
        player.hand = this.cardPool.drawWhiteCards(player.handSize);
        break;
      }

      case PowerUpType.TINFOIL_HAT: {
        player.tinfoilHatRoundsLeft = GAME_DEFAULTS.TINFOIL_HAT_DURATION_ROUNDS;
        break;
      }

      case PowerUpType.NUCLEAR_OPTION: {
        this.submissions.clear();
        for (const p of this.players.values()) {
          if (p.id === this.currentJudgeId || p.isEliminated) continue;
          this.cardPool.discardWhiteCards(p.hand);
          p.hand = this.cardPool.drawWhiteCards(p.handSize);
          events.push({
            target: p.id,
            event: 'HAND_UPDATE',
            payload: this.buildHandUpdate(p),
          });
        }
        this.phase = GamePhase.SUBMISSION;
        break;
      }

      case PowerUpType.STEAL_YOUR_ANSWER: {
        if (!targetPlayerId) break;
        const target = this.players.get(targetPlayerId);
        if (!target) break;
        if (
          target.tinfoilHatRoundsLeft > 0 ||
          target.activeCharacterCard?.type === CharacterCardType.THE_DIPLOMAT
        ) {
          break;
        }

        const stolenSub = this.submissions.get(targetPlayerId);
        if (stolenSub) {
          this.submissions.delete(targetPlayerId);
          this.submissions.set(playerId, {
            ...stolenSub,
            submissionId: uid('sub'),
            playerId,
          });
        }
        break;
      }

      case PowerUpType.REVERSE_CARD: {
        this.reverseCardActive = true;
        break;
      }

      case PowerUpType.BLACK_MARKET_PASS: {
        const extraCards = this.cardPool.drawWhiteCards(
          GAME_DEFAULTS.SIDE_DECK_DRAW_COUNT,
        );
        player.hand.push(...extraCards);
        break;
      }

      case PowerUpType.HAND_SHACKLE: {
        if (!targetPlayerId) break;
        const target = this.players.get(targetPlayerId);
        if (!target || target.id === playerId || target.tinfoilHatRoundsLeft > 0) break;
        target.handSize = Math.max(GAME_DEFAULTS.MIN_HAND_SIZE, target.handSize - 1);
        break;
      }

      case PowerUpType.CONE_OF_SHAME: {
        if (!targetPlayerId) break;
        const target = this.players.get(targetPlayerId);
        if (!target || target.id === playerId || target.tinfoilHatRoundsLeft > 0) break;
        target.score = Math.max(0, target.score - 1);
        break;
      }

      case PowerUpType.XRAY_SPECS:
      case PowerUpType.NOPE:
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

    const clampedWager = Math.min(
      Math.max(0, wager),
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

  private findSubmission(submissionId: string): Submission | undefined {
    for (const sub of this.submissions.values()) {
      if (sub.submissionId === submissionId) return sub;
    }
    return undefined;
  }

  hasMod(mod: GameMod): boolean {
    return this.settings.activeMods.includes(mod);
  }

  private isValidPowerUpTiming(timing: string): boolean {
    if (timing === 'ANY' || timing === 'INSTANT' || timing === 'PASSIVE') return true;
    const phaseTimingMap: Record<string, GamePhase[]> = {
      ROUND_INIT: [GamePhase.ROUND_INIT, GamePhase.PROMPT_REVEAL, GamePhase.SUBMISSION],
      SUBMISSION: [GamePhase.SUBMISSION],
      INTERCEPTION: [GamePhase.INTERCEPTION],
      POST_JUDGING: [GamePhase.VERDICT_AND_VETO],
    };
    const validPhases = phaseTimingMap[timing];
    return Boolean(validPhases && validPhases.includes(this.phase));
  }

  /** Replenishes white cards to `handSize` and rolls communal power-up pull if needed. */
  private replenishHand(player: InternalPlayer, events: GameEvent[]): void {
    const deficit = player.handSize - player.hand.length;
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
      sideDeckDrawAvailable: player.score >= GAME_DEFAULTS.SIDE_DECK_COST,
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
      handSize: p.handSize,
      strikes: p.strikes,
      isEliminated: p.isEliminated,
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
      settings: this.settings,
      players: this.getPublicPlayerList(),
      phase: this.phase,
      currentRound: this.currentRound,
    };
  }
}

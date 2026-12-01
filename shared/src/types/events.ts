// =============================================================================
// events.ts — Typed Socket.io event maps and payload interfaces
//
// Implements the contract specified in docs/WEBSOCKET_PROTOCOL.md.
// Both client and server import these types for full compile-time safety.
// =============================================================================

import type { GamePhase, PlotTwistType, AnimationCue, AudioCue, AfkAction } from './game';
import type {
  BlackCard,
  WhiteCard,
  PowerUpCard,
  PowerUpType,
  EventCard,
  CharacterCard,
  WildCardOverride,
  Submission,
} from './cards';
import type { Player } from './player';
import type { RoomSettings } from './rooms';

// ─────────────────────────────────────────────────────────────────────────────
//  CLIENT → SERVER PAYLOADS
// ─────────────────────────────────────────────────────────────────────────────

/** Create a new game room. */
export interface CreateRoomPayload {
  hostPlayerName: string;
  avatarId: string;
  settings: Partial<RoomSettings>;
}

/**
 * Join an existing room by code.
 * See: docs/WEBSOCKET_PROTOCOL.md § 1.1
 */
export interface JoinRoomPayload {
  roomCode: string;
  password?: string;
  playerName: string;
  avatarId: string;
  /** True if this connection is a TV / spectator-only display. */
  isHostScreen: boolean;
  /** Present if reconnecting after a disconnect. */
  reconnectToken?: string;
}

/**
 * Submit white card(s) for the current round.
 * See: docs/WEBSOCKET_PROTOCOL.md § 2.3
 */
export interface SubmitCardPayload {
  whiteCardIds: string[];
  /** True if the player activated Double Down for this submission. */
  isDoubleDown: boolean;
  /** Present when submitting Wild White Cards (BLANK / IMPERSONATE). */
  wildOverrides?: WildCardOverride[];
}

/**
 * Activate a power-up from the player's inventory.
 * See: docs/WEBSOCKET_PROTOCOL.md § 3.1
 */
export interface ActivatePowerUpPayload {
  powerUpId: string;
  /** Required for targeted power-ups (e.g. Steal Your Answer, Hand Shackle). */
  targetPlayerId?: string;
}

/**
 * Discard a power-up when inventory is full (burn-to-discard mechanic).
 * See: docs/WEBSOCKET_PROTOCOL.md § 3.4
 */
export interface DiscardPowerUpPayload {
  discardedPowerUpId: string;
}

/** Judge selects the winning submission. */
export interface JudgePickWinnerPayload {
  submissionId: string;
}

/** Judge marks the worst submission (for Last Man Standing / The Traitor). */
export interface JudgeMarkWorstPayload {
  submissionId: string;
}

/** Judge selects top-2 finalists (Defense Attorney mod). */
export interface JudgePickFinalistsPayload {
  finalistSubmissionIds: [string, string];
}

/**
 * Cast a veto vote in People's Court.
 * See: docs/WEBSOCKET_PROTOCOL.md § 4.3
 */
export interface CastVetoVotePayload {
  voteToOverrule: boolean;
}

/**
 * Resolve an AFK judge situation.
 * See: docs/WEBSOCKET_PROTOCOL.md § 5.1
 */
export interface TriggerAfkActionPayload {
  action: AfkAction;
}

/** Chat message within a room. */
export interface ChatMessagePayload {
  playerId: string;
  playerName: string;
  message: string;
  timestamp: number;
}

// ─────────────────────────────────────────────────────────────────────────────
//  SERVER → CLIENT PAYLOADS
// ─────────────────────────────────────────────────────────────────────────────

/** Confirmation that a room was created. */
export interface RoomCreatedPayload {
  roomCode: string;
  playerId: string;
  sessionToken: string;
  settings: RoomSettings;
}

/**
 * Confirmation that the player joined a room.
 * See: docs/WEBSOCKET_PROTOCOL.md § 1.2
 */
export interface RoomJoinedPayload {
  playerId: string;
  sessionToken: string;
  isHost: boolean;
  roomSettings: RoomSettings;
  gameState: GamePhase;
  players: Player[];
}

/** Broadcast: a new player entered the room. */
export interface PlayerJoinedPayload {
  player: Player;
}

/** Broadcast: a player left the room. */
export interface PlayerLeftPayload {
  playerId: string;
  reason: 'left' | 'disconnected' | 'kicked';
  /** Set if the host left and a new host was auto-assigned. */
  newHostId?: string;
}

/**
 * Broadcast: a new round begins.
 * See: docs/WEBSOCKET_PROTOCOL.md § 2.1
 */
export interface RoundStartPayload {
  roundNumber: number;
  totalRounds: number;
  judgePlayerId: string;
  blackCard: BlackCard;
  activePlotTwist: PlotTwistType | null;
  /** Round-wide Event Card drawn alongside the black card (if EVENT_CARDS mod enabled). */
  activeEventCard: EventCard | null;
  /** Judge Character Card (e.g. Villain persona, if VILLAIN_MODE / CHARACTER_CARDS enabled). */
  judgeCharacterCard: CharacterCard | null;
  /** Remaining rounds where power-ups are disabled (from EMP Jammer). */
  powerupsDisabledRoundsLeft: number;
}

/**
 * Private: updated hand sent to an individual player.
 * See: docs/WEBSOCKET_PROTOCOL.md § 2.2
 */
export interface HandUpdatePayload {
  whiteCards: WhiteCard[];
  powerUps: PowerUpCard[];
  /** Remaining Double Down charges available to this player. */
  doubleDownCharges: number;
  /** Assigned Character Card for this player (including secret Traitor role). */
  assignedCharacterCard: CharacterCard | null;
  sideDeckDrawAvailable: boolean;
}

/** Broadcast: acknowledges a submission without revealing the card content. */
export interface SubmissionReceivedPayload {
  playerId: string;
  totalSubmissions: number;
  totalExpected: number;
}

/**
 * Broadcast: judge begins reading — reveal all submitted cards (anonymously).
 * Player identity is hidden during deliberation and revealed after winner pick.
 */
export interface CardsRevealedPayload {
  submissions: Array<{
    submissionId: string;
    whiteCards: WhiteCard[];
    isDoubleDown: boolean;
  }>;
}

/**
 * Broadcast: a power-up was activated — play animations & SFX.
 * See: docs/WEBSOCKET_PROTOCOL.md § 3.2
 */
export interface PowerUpTriggeredPayload {
  powerUpId: string;
  powerUpType: PowerUpType;
  activatedByPlayerId: string;
  targetPlayerId?: string;
  animationCue: AnimationCue;
  audioCue: AudioCue;
}

/**
 * Private: player has 5 power-ups and drew a 6th — must discard one.
 * See: docs/WEBSOCKET_PROTOCOL.md § 3.3
 */
export interface PowerUpLimitExceededPayload {
  newPowerUp: PowerUpCard;
  currentPowerUps: PowerUpCard[];
}

/**
 * Broadcast: Defense Attorney finalists selected by the judge.
 * See: docs/WEBSOCKET_PROTOCOL.md § 4.1
 */
export interface DefenseAttorneyFinalistsPayload {
  finalistOne: { submissionId: string; playerId: string; text: string };
  finalistTwo: { submissionId: string; playerId: string; text: string };
  timerSeconds: number;
}

/**
 * Broadcast: People's Court veto window opens after judge's verdict.
 * See: docs/WEBSOCKET_PROTOCOL.md § 4.2
 */
export interface PeoplesCourtVetoWindowPayload {
  initialWinnerId: string;
  windowDurationSeconds: number;
  /** Number of veto votes needed to overturn (66% of non-judges). */
  requiredVotes: number;
}

/** Broadcast: round concluded with a winner. */
export interface RoundEndPayload {
  winnerPlayerId: string;
  winnerName: string;
  winningSubmission: Submission;
  /** Updated scoreboard: { playerId → newScore }. */
  scores: Record<string, number>;
  animationCue: AnimationCue;
  audioCue: AudioCue;
}

/** Broadcast: game is over — show final scoreboard. */
export interface GameOverPayload {
  finalScores: Array<{ playerId: string; playerName: string; score: number }>;
  winnerId: string;
  winnerName: string;
}

/**
 * Broadcast: a disconnected player has reconnected.
 * See: docs/WEBSOCKET_PROTOCOL.md § 5.2
 */
export interface PlayerReconnectedPayload {
  playerId: string;
  playerName: string;
  status: 'SPECTATING_UNTIL_NEXT_ROUND';
}

/** Private: an error occurred (invalid action, bad room code, etc.). */
export interface ErrorPayload {
  code: string;
  message: string;
}

// ─────────────────────────────────────────────────────────────────────────────
//  TYPED SOCKET.IO EVENT MAPS
//
//  These interfaces are used as type parameters for Socket.io's Server and
//  Socket classes, giving full compile-time type checking for every emit/on.
// ─────────────────────────────────────────────────────────────────────────────

/** Events emitted by the client, received by the server. */
export interface ClientToServerEvents {
  CREATE_ROOM: (payload: CreateRoomPayload) => void;
  JOIN_ROOM: (payload: JoinRoomPayload) => void;
  START_GAME: () => void;
  SUBMIT_CARD: (payload: SubmitCardPayload) => void;
  SIDE_DECK_DRAW: () => void;
  ACTIVATE_POWERUP: (payload: ActivatePowerUpPayload) => void;
  DISCARD_POWERUP: (payload: DiscardPowerUpPayload) => void;
  JUDGE_PICK_WINNER: (payload: JudgePickWinnerPayload) => void;
  JUDGE_MARK_WORST: (payload: JudgeMarkWorstPayload) => void;
  JUDGE_PICK_FINALISTS: (payload: JudgePickFinalistsPayload) => void;
  CAST_VETO_VOTE: (payload: CastVetoVotePayload) => void;
  TRIGGER_AFK_ACTION: (payload: TriggerAfkActionPayload) => void;
  CHAT_MESSAGE: (payload: ChatMessagePayload) => void;
}

/** Events emitted by the server, received by the client. */
export interface ServerToClientEvents {
  ROOM_CREATED: (payload: RoomCreatedPayload) => void;
  ROOM_JOINED: (payload: RoomJoinedPayload) => void;
  PLAYER_JOINED: (payload: PlayerJoinedPayload) => void;
  PLAYER_LEFT: (payload: PlayerLeftPayload) => void;
  ROUND_START: (payload: RoundStartPayload) => void;
  HAND_UPDATE: (payload: HandUpdatePayload) => void;
  SUBMISSION_RECEIVED: (payload: SubmissionReceivedPayload) => void;
  CARDS_REVEALED: (payload: CardsRevealedPayload) => void;
  POWERUP_TRIGGERED: (payload: PowerUpTriggeredPayload) => void;
  POWERUP_LIMIT_EXCEEDED: (payload: PowerUpLimitExceededPayload) => void;
  DEFENSE_ATTORNEY_FINALISTS: (payload: DefenseAttorneyFinalistsPayload) => void;
  PEOPLES_COURT_VETO_WINDOW: (payload: PeoplesCourtVetoWindowPayload) => void;
  ROUND_END: (payload: RoundEndPayload) => void;
  GAME_OVER: (payload: GameOverPayload) => void;
  PLAYER_RECONNECTED: (payload: PlayerReconnectedPayload) => void;
  ERROR: (payload: ErrorPayload) => void;
  CHAT_MESSAGE: (payload: ChatMessagePayload) => void;
}

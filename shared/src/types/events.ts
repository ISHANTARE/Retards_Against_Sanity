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
import type { Player, WhiteCardChoice } from './player';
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
  /** True if the player is using Double Down (submitting a second, separate answer). */
  isDoubleDown: boolean;
  /**
   * Double Down only: the cards for the second answer (same count as the black
   * card's pick). Both answers are judged as separate anonymous entries.
   */
  doubleDownWhiteCardIds?: string[];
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

/** Play a NOPE! on the open reaction window. */
export interface PlayNopePayload {
  reactionId: string;
}

/** The Traitor: accuse a player of being the Traitor (during deliberation). */
export interface AccusePayload {
  playerId: string;
}

/** The Final Boss: the challenger picks this round's black card. */
export interface ChoosePromptPayload {
  blackCardId: string;
}

/** Unhinged Debate: the judge keeps the winner (null) or switches to another answer. */
export interface DebateVerdictPayload {
  submissionId: string | null;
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

/** Client → server: send a chat message. Identity and timestamp are added by the server. */
export interface SendChatPayload {
  message: string;
}

/** Keep these pulled white cards (the rest are discarded). See WHITE_CARD_CHOICE. */
export interface ResolveWhiteChoicePayload {
  keepCardIds: string[];
}

/** The Auction mod: wager points on your own submission during INTERCEPTION. */
export interface PlaceWagerPayload {
  wager: number;
}

/** Server → client: a chat message, built server-side (cannot be spoofed). */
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
  /** Assigned Character Card for this player (secret Traitor role, or the judge's Villain persona). */
  assignedCharacterCard: CharacterCard | null;
  /** True if a side-deck pull is allowed right now. */
  sideDeckDrawAvailable: boolean;
  /** Pulled white cards awaiting a keep/discard choice (hand cap reached). */
  pendingWhiteChoice: WhiteCardChoice | null;
  /** A 6th power-up awaiting a keep/burn choice (tray full). */
  pendingPowerUp: PowerUpCard | null;
}

/** Private: pulled white cards don't all fit under the hand cap. Answer with RESOLVE_WHITE_CHOICE. */
export type WhiteCardChoicePayload = WhiteCardChoice;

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
  /** Anonymous: no player IDs, no Double Down flag. A doubling player has two entries here. */
  submissions: Array<{
    submissionId: string;
    whiteCards: WhiteCard[];
  }>;
}

/**
 * Broadcast: a power-up was activated — play animations & SFX.
 * See: docs/WEBSOCKET_PROTOCOL.md § 3.2
 */
export interface PowerUpTriggeredPayload {
  powerUpId: string;
  powerUpType: PowerUpType;
  /** Omitted for targeted power-ups, which are anonymous. */
  activatedByPlayerId?: string;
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
  /** The Traitor: who it was, and whether the table caught them. */
  traitor?: { playerId: string; playerName: string; caught: boolean; votes: number };
  /** Last Man Standing: who took this round's strike. */
  strike?: { playerId: string; playerName: string; strikes: number; eliminated: boolean };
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
  /** PLAYING if they're back before judging starts; otherwise they watch until next round. */
  status: 'PLAYING' | 'SPECTATING_UNTIL_NEXT_ROUND';
}

/** Broadcast: the host role moved (host left, or didn't return within the grace period). */
export interface HostChangedPayload {
  previousHostId: string | null;
  newHostId: string;
}

/** Private: X-Ray Specs result — up to 2 face-down submissions, sent only to the user. */
export interface XRayRevealPayload {
  submissions: Array<{ submissionId: string; whiteCards: WhiteCard[] }>;
}

/** Private: an error occurred (invalid action, bad room code, etc.). */
export interface ErrorPayload {
  code: string;
  message: string;
}

// ─────────────────────────────────────────────────────────────────────────────
//  PROTOCOL v2: STATE SNAPSHOT & LOBBY ACTIONS  (docs/WEBSOCKET_PROTOCOL.md §7)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Private: everything this player may see, sent after every state change.
 * Clients render from the latest snapshot; delta events are only cues.
 */
export interface GameStateSnapshot {
  version: 2;
  /** Server clock (ms epoch), so clients can correct for clock skew. */
  serverTime: number;
  roomCode: string;
  phase: GamePhase;
  /** When the current phase's timer fires (ms epoch), or null if untimed. */
  phaseEndsAt: number | null;
  round: number;
  totalRounds: number;
  hostPlayerId: string | null;
  judgePlayerId: string | null;
  settings: RoomSettings & { hasPassword: boolean };
  players: Player[];
  blackCard: BlackCard | null;
  activePlotTwist: PlotTwistType | null;
  activeEventCard: EventCard | null;
  /** Always null in Villain Mode (the judge sees it in `you.hand`). */
  judgeCharacterCard: CharacterCard | null;
  powerupsDisabledRoundsLeft: number;
  /** Who has submitted this round (never what). */
  submittedPlayerIds: string[];
  /** From DELIBERATION on: anonymous answers in reveal order. */
  revealedSubmissions: Array<{ submissionId: string; whiteCards: WhiteCard[] }> | null;
  defenseFinalistIds: [string, string] | null;
  vetoWindow: { initialWinnerId: string; requiredVotes: number; votesCast: number } | null;
  /** During ROUND_RESULTS: who won and with what. */
  lastRoundResult: RoundEndPayload | null;
  /** A power-up waiting out its NOPE! window that you're allowed to know about. */
  reaction: ReactionView | null;
  /** Rhyme Time was played this round: answers must rhyme (a social rule). */
  rhymeTimeActive: boolean;
  /** The Final Boss: the challenger is choosing the black card. */
  promptChoice: { chooserId: string; options: BlackCard[] } | null;
  /** The Final Boss: who the Boss is and who still gets a turn to challenge. */
  finalBoss: { bossId: string; challengerIds: string[] } | null;
  /** Unhinged Debate: the answer the judge picked, now being contested. */
  debate: { submissionId: string } | null;
  /** During GAME_OVER: the final scoreboard. */
  finalScores: GameOverPayload | null;
  you: {
    playerId: string;
    isHost: boolean;
    isJudge: boolean;
    isSpectating: boolean;
    hasSubmitted: boolean;
    /** The Traitor: who you've accused this round (if anyone). */
    accusedPlayerId: string | null;
    hand: HandUpdatePayload;
  };
}

/**
 * A power-up waiting out its NOPE! window, as one player sees it.
 * TARGET: it's aimed at you ("Your card is being stolen!"). PLAYER: you played
 * it. WITNESS: a public card someone else played. Never names who played it.
 */
export interface ReactionView {
  id: string;
  powerUpType: PowerUpType;
  role: 'TARGET' | 'PLAYER' | 'WITNESS';
  endsAt: number;
  /** An odd number of NOPE!s has been played: right now the card is cancelled. */
  cancelled: boolean;
  /** You hold a NOPE! and it's your turn to answer. */
  canNope: boolean;
}

/**
 * TV / host screen (M8): the public table only. No hand, no "you", and only
 * reaction windows everyone may see (secret Steals stay secret).
 */
export type TableSnapshot = Omit<GameStateSnapshot, 'you' | 'reaction'> & {
  reaction: { powerUpType: PowerUpType; endsAt: number; cancelled: boolean } | null;
};

/** Host: kick a player. */
export interface KickPlayerPayload {
  playerId: string;
}

/** Host, lobby only: change room settings. */
export interface UpdateSettingsPayload {
  settings: Partial<RoomSettings>;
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
  JUDGE_PICK_FINALISTS: (payload: JudgePickFinalistsPayload) => void;
  CAST_VETO_VOTE: (payload: CastVetoVotePayload) => void;
  TRIGGER_AFK_ACTION: (payload: TriggerAfkActionPayload) => void;
  CHAT_MESSAGE: (payload: SendChatPayload) => void;
  PLACE_WAGER: (payload: PlaceWagerPayload) => void;
  RESOLVE_WHITE_CHOICE: (payload: ResolveWhiteChoicePayload) => void;
  LEAVE_ROOM: () => void;
  PLAY_NOPE: (payload: PlayNopePayload) => void;
  ACCUSE: (payload: AccusePayload) => void;
  CHOOSE_PROMPT: (payload: ChoosePromptPayload) => void;
  DEBATE_VERDICT: (payload: DebateVerdictPayload) => void;
  KICK_PLAYER: (payload: KickPlayerPayload) => void;
  UPDATE_SETTINGS: (payload: UpdateSettingsPayload) => void;
  PLAY_AGAIN: () => void;
  REQUEST_SYNC: () => void;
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
  XRAY_REVEAL: (payload: XRayRevealPayload) => void;
  WHITE_CARD_CHOICE: (payload: WhiteCardChoicePayload) => void;
  STATE_SYNC: (payload: GameStateSnapshot) => void;
  TABLE_SYNC: (payload: TableSnapshot) => void;
  SCREEN_JOINED: (payload: { roomCode: string }) => void;
  HOST_CHANGED: (payload: HostChangedPayload) => void;
  REACTION_WINDOW: (payload: ReactionView) => void;
  POWERUP_CANCELLED: (payload: { powerUpType: PowerUpType }) => void;
  ERROR: (payload: ErrorPayload) => void;
  CHAT_MESSAGE: (payload: ChatMessagePayload) => void;
}

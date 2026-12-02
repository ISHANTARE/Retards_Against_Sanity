// =============================================================================
// rooms.ts — Room configuration and state types
// =============================================================================

import type { GamePhase, GameMod } from './game';
import type { PowerUpGroup } from './cards';
import type { Player } from './player';

/** Room visibility / access control. */
export enum RoomVisibility {
  PUBLIC = 'PUBLIC',
  PRIVATE = 'PRIVATE',
}

/**
 * Configurable room settings chosen by the host in the lobby.
 * These are locked once the game starts.
 */
export interface RoomSettings {
  maxRounds: number;
  maxPlayers: number;
  turnTimerSeconds: number;
  defenseTimerSeconds: number;
  /** Default number of white cards per hand (typically 7 or 10). */
  handSize: number;
  /** Empty array = 100% pure Vanilla CAH. */
  activeMods: GameMod[];
  /**
   * Which power-up categories can appear when GameMod.POWERUPS is active.
   * Defaults to ['MODIFIER', 'CHAOS', 'PUNISHMENT'].
   */
  enabledPowerUpGroups?: PowerUpGroup[];
  /**
   * SIDE_DECK mod only: whether each side-deck pull costs 1 point.
   * Host toggle, set before the game starts. Defaults to true.
   */
  sideDeckCostsPoint?: boolean;
  /** "First to X points": 0 or unset = off; the round limit still applies. */
  pointsToWin?: number;
  selectedDeckIds: string[];
  visibility: RoomVisibility;
  /** Required to join a private room. */
  password?: string;
}

/** One entry of the public room list (GET /api/rooms). No secrets. */
export interface PublicRoomSummary {
  roomCode: string;
  hostName: string;
  playerCount: number;
  maxPlayers: number;
  phase: GamePhase;
  activeMods: GameMod[];
  hasPassword: boolean;
  /** True if a new player can join right now (lobby, not full). */
  isJoinable: boolean;
}

/**
 * Full room state snapshot.
 * Sent to players on join and used internally by the server's room manager.
 */
export interface RoomInfo {
  roomCode: string;
  hostPlayerId: string;
  settings: RoomSettings;
  players: Player[];
  phase: GamePhase;
  currentRound: number;
}

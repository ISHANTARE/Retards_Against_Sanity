// =============================================================================
// schemas/index.ts — Runtime validation for everything a client can send
//
// Every Socket.io payload and REST body is parsed with one of these schemas
// before it reaches game logic. Anything that doesn't match is rejected with
// an INVALID_PAYLOAD error instead of crashing the server or corrupting state.
//
// Numbers are bounded, strings are length-capped, enums are checked, and
// unknown fields are stripped.
// =============================================================================

import { z } from 'zod';
import { GameMod } from '../types/game';
import { RoomVisibility } from '../types/rooms';
import { GAME_DEFAULTS, SETTINGS_LIMITS } from '../constants/game';

// ── Building blocks ─────────────────────────────────────────────────────────

/** Any server-issued identifier (player, card, submission, power-up, deck). */
const id = z.string().min(1).max(128);

const playerName = z.string().trim().min(1).max(GAME_DEFAULTS.PLAYER_NAME_MAX_LENGTH);

const boundedInt = (limits: { min: number; max: number }) =>
  z.number().int().min(limits.min).max(limits.max);

// ── Room settings ───────────────────────────────────────────────────────────

export const RoomSettingsInputSchema = z.object({
  maxRounds: boundedInt(SETTINGS_LIMITS.maxRounds).optional(),
  maxPlayers: boundedInt(SETTINGS_LIMITS.maxPlayers).optional(),
  turnTimerSeconds: boundedInt(SETTINGS_LIMITS.turnTimerSeconds).optional(),
  defenseTimerSeconds: boundedInt(SETTINGS_LIMITS.defenseTimerSeconds).optional(),
  handSize: boundedInt(SETTINGS_LIMITS.handSize).optional(),
  activeMods: z
    .array(z.enum(GameMod))
    .max(Object.keys(GameMod).length)
    .transform((mods) => [...new Set(mods)])
    .optional(),
  enabledPowerUpGroups: z
    .array(z.enum(['MODIFIER', 'CHAOS', 'PUNISHMENT']))
    .max(3)
    .transform((groups) => [...new Set(groups)])
    .optional(),
  selectedDeckIds: z
    .array(id)
    .max(SETTINGS_LIMITS.selectedDeckIds.max)
    .transform((ids) => [...new Set(ids)])
    .optional(),
  visibility: z.enum(RoomVisibility).optional(),
  password: z.string().max(SETTINGS_LIMITS.password.max).optional(),
  sideDeckCostsPoint: z.boolean().optional(),
  pointsToWin: z
    .number()
    .int()
    .min(SETTINGS_LIMITS.pointsToWin.min)
    .max(SETTINGS_LIMITS.pointsToWin.max)
    .optional(),
});

// ── Client → Server payloads ────────────────────────────────────────────────

export const CreateRoomSchema = z.object({
  hostPlayerName: playerName,
  avatarId: z.string().max(40).default('avatar_01'),
  settings: RoomSettingsInputSchema.default({}),
});

export const JoinRoomSchema = z.object({
  roomCode: z.string().trim().toUpperCase().min(1).max(8),
  password: z.string().max(SETTINGS_LIMITS.password.max).optional(),
  /** May be omitted when reconnecting with a token. */
  playerName: z.string().trim().max(GAME_DEFAULTS.PLAYER_NAME_MAX_LENGTH).default(''),
  avatarId: z.string().max(40).default('avatar_01'),
  isHostScreen: z.boolean().default(false),
  reconnectToken: z.string().max(128).optional(),
});

export const SubmitCardSchema = z.object({
  whiteCardIds: z.array(id).min(1).max(3),
  isDoubleDown: z.boolean().default(false),
  doubleDownWhiteCardIds: z.array(id).max(3).default([]),
  wildOverrides: z
    .array(
      z.object({
        cardId: id,
        customText: z.string().max(GAME_DEFAULTS.BLANK_CARD_MAX_LENGTH * 2).optional(),
        targetPlayerId: id.optional(),
      }),
    )
    .max(6)
    .default([]),
});

export const ActivatePowerUpSchema = z.object({
  powerUpId: id,
  targetPlayerId: id.optional(),
});

export const DiscardPowerUpSchema = z.object({ discardedPowerUpId: id });

export const JudgePickWinnerSchema = z.object({ submissionId: id });

export const PlayNopeSchema = z.object({ reactionId: id });

export const AccuseSchema = z.object({ playerId: id });

export const ChoosePromptSchema = z.object({ blackCardId: id });

export const DebateVerdictSchema = z.object({ submissionId: id.nullable() });

export const JudgePickFinalistsSchema = z.object({
  finalistSubmissionIds: z.tuple([id, id]),
});

export const CastVetoVoteSchema = z.object({ voteToOverrule: z.boolean() });

export const TriggerAfkActionSchema = z.object({
  action: z.enum(['ASSIGN_RANDOM', 'WAIT_FOR_JUDGE']),
});

/** Chat: only the text comes from the client; identity and time are added by the server. */
export const SendChatSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1)
    .transform((m) => m.slice(0, GAME_DEFAULTS.CHAT_MAX_LENGTH)),
});

export const PlaceWagerSchema = z.object({
  wager: z.number().int().min(0).max(GAME_DEFAULTS.AUCTION_MAX_WAGER),
});

export const ResolveWhiteChoiceSchema = z.object({
  keepCardIds: z.array(id).max(GAME_DEFAULTS.SIDE_DECK_DRAW_COUNT),
});

export const KickPlayerSchema = z.object({ playerId: id });

export const UpdateSettingsSchema = z.object({ settings: RoomSettingsInputSchema });

/** For events that carry no payload. Anything sent is ignored. */
export const NoPayloadSchema = z.unknown();

// ── REST: deck studio ───────────────────────────────────────────────────────

const cardText = z.string().trim().min(1).max(300);

export const DeckCardsSchema = z.object({
  blackCards: z
    .array(
      z.object({
        text: cardText,
        pickCount: z.number().int().min(1).max(3).optional(),
      }),
    )
    .max(2000),
  whiteCards: z.array(cardText).max(5000),
});

export const CreateDeckBodySchema = DeckCardsSchema.extend({
  name: z.string().trim().min(1).max(80),
  description: z.string().max(500).optional(),
  isPublic: z.boolean().optional(),
});

export const UpdateDeckBodySchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().max(500).optional(),
  isPublic: z.boolean().optional(),
  blackCards: DeckCardsSchema.shape.blackCards.optional(),
  whiteCards: DeckCardsSchema.shape.whiteCards.optional(),
});

// ── Inferred types ──────────────────────────────────────────────────────────

export type RoomSettingsInput = z.output<typeof RoomSettingsInputSchema>;

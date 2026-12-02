// =============================================================================
// CardPool.ts — Shuffled Draw Pile Manager
//
// Manages the communal black card, white card (including optional Wild Cards),
// power-up pulls (filtered by enabled groups), event cards, and character cards.
// Uses Fisher-Yates shuffle for uniform randomness.
//
// This module is pure logic — no I/O, no Socket.io, no Prisma imports.
// =============================================================================

import { randomBytes } from 'node:crypto';
import {
  POWERUP_REGISTRY,
  EVENT_CARD_REGISTRY,
  CHARACTER_CARD_REGISTRY,
  GAME_DEFAULTS,
  PowerUpType,
  EventCardType,
  CharacterCardType,
} from '@ras/shared';
import type {
  BlackCard,
  WhiteCard,
  PowerUpCard,
  PowerUpGroup,
  EventCard,
  CharacterCard,
} from '@ras/shared';

// ─── Fisher-Yates Shuffle ────────────────────────────────────────────────────

/**
 * Shuffles an array in place using the Fisher-Yates algorithm.
 * Returns the same array reference (mutated).
 */
export function shuffle<T>(array: T[]): T[] {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

// ─── Unique ID Generator ────────────────────────────────────────────────────

/**
 * Generates an unguessable ID for in-memory game objects (96 random bits).
 * IDs are broadcast to clients, so they must not encode time or order:
 * sequential IDs used to reveal who submitted which card.
 */
export function uid(prefix: string = 'id'): string {
  return `${prefix}_${randomBytes(12).toString('base64url')}`;
}

/** Generates a secret session token (256 random bits) for reconnects. */
export function secureToken(): string {
  return randomBytes(32).toString('base64url');
}

// ─── Power-ups not yet implemented ──────────────────────────────────────────

/**
 * Power-ups whose effect isn't built yet. They are never dealt, so players
 * can't waste a turn on a card that does nothing.
 * NOPE! needs a reaction-window system (see docs/REVIEW_NOTES.md §2.1).
 */
export const DISABLED_POWERUPS: ReadonlySet<PowerUpType> = new Set([PowerUpType.NOPE]);

// ─── CardPool Class ──────────────────────────────────────────────────────────

export class CardPool {
  private blackDrawPile: BlackCard[] = [];
  private blackDiscardPile: BlackCard[] = [];

  private whiteDrawPile: WhiteCard[] = [];
  private whiteDiscardPile: WhiteCard[] = [];
  private wildCardsInjected: boolean = false;

  /**
   * Initialises the pool with deck data loaded from the database.
   * Cards are deep-cloned so the pool owns its own copies.
   * Strictly Black & White cards by default; Wild Cards are injected separately
   * only when GameMod.WILD_CARDS is enabled.
   */
  init(
    blackCards: Array<{ id: string; text: string; pickCount: number }>,
    whiteCards: Array<{ id: string; text: string; wildType?: WhiteCard['wildType'] }>,
  ): void {
    this.blackDrawPile = blackCards.map((c) => ({
      id: c.id,
      text: c.text,
      pickCount: c.pickCount,
    }));
    this.blackDiscardPile = [];

    this.whiteDrawPile = whiteCards.map((c) => ({
      id: c.id,
      text: c.text,
      ...(c.wildType ? { wildType: c.wildType } : {}),
    }));
    this.whiteDiscardPile = [];
    this.wildCardsInjected = false;

    shuffle(this.blackDrawPile);
    shuffle(this.whiteDrawPile);
  }

  /**
   * Mixes special Wild White Cards (Blank & Impersonate) into the white draw pile.
   * Called once at game start ONLY if GameMod.WILD_CARDS is enabled.
   */
  injectWildCards(copiesPerType: number = GAME_DEFAULTS.WILD_CARD_COPIES_PER_TYPE): void {
    if (this.wildCardsInjected) return;
    this.wildCardsInjected = true;

    for (let i = 0; i < copiesPerType; i++) {
      this.whiteDrawPile.push({
        id: uid('wc_wild_blank'),
        text: 'Blank White Card — Write your own answer',
        wildType: 'BLANK',
      });
      this.whiteDrawPile.push({
        id: uid('wc_wild_imp'),
        text: 'Impersonate Card — Copy another player’s answer',
        wildType: 'IMPERSONATE',
      });
    }

    shuffle(this.whiteDrawPile);
  }

  // ── Black Cards ──────────────────────────────────────────────────────────

  /**
   * Draws a single black card from the pile.
   * Reshuffles discards back in if the draw pile is empty.
   */
  drawBlackCard(): BlackCard | null {
    if (this.blackDrawPile.length === 0) {
      if (this.blackDiscardPile.length === 0) return null;
      this.blackDrawPile = shuffle([...this.blackDiscardPile]);
      this.blackDiscardPile = [];
    }
    return this.blackDrawPile.pop()!;
  }

  /** Returns a used black card to the discard pile. */
  discardBlackCard(card: BlackCard): void {
    this.blackDiscardPile.push(card);
  }

  // ── White Cards ──────────────────────────────────────────────────────────

  /**
   * Draws `count` white cards from the pile.
   * Reshuffles discards back in if needed.
   */
  drawWhiteCards(count: number): WhiteCard[] {
    const drawn: WhiteCard[] = [];
    for (let i = 0; i < count; i++) {
      if (this.whiteDrawPile.length === 0) {
        if (this.whiteDiscardPile.length === 0) break;
        this.whiteDrawPile = shuffle([...this.whiteDiscardPile]);
        this.whiteDiscardPile = [];
      }
      drawn.push(this.whiteDrawPile.pop()!);
    }
    return drawn;
  }

  /** Returns used white cards to the discard pile. */
  discardWhiteCards(cards: WhiteCard[]): void {
    this.whiteDiscardPile.push(...cards);
  }

  // ── Diagnostics ────────────────────────────────────────────────────────

  get blackRemaining(): number {
    return this.blackDrawPile.length;
  }

  get whiteRemaining(): number {
    return this.whiteDrawPile.length;
  }

  get totalBlack(): number {
    return this.blackDrawPile.length + this.blackDiscardPile.length;
  }

  get totalWhite(): number {
    return this.whiteDrawPile.length + this.whiteDiscardPile.length;
  }
}

// ─── Power-Up Card Generator ─────────────────────────────────────────────────

/**
 * Creates a fresh PowerUpCard instance of the given type.
 */
export function createPowerUpCard(type: PowerUpType): PowerUpCard {
  const def = POWERUP_REGISTRY[type];
  return {
    id: uid('pu'),
    type: def.type,
    group: def.group,
    name: def.name,
    description: def.description,
  };
}

/**
 * Draws a random power-up card, optionally filtered by enabled power-up groups
 * (MODIFIER, CHAOS, PUNISHMENT).
 */
export function drawRandomPowerUp(enabledGroups?: PowerUpGroup[]): PowerUpCard {
  const allDefs = Object.values(POWERUP_REGISTRY).filter((d) => !DISABLED_POWERUPS.has(d.type));
  const eligible =
    enabledGroups && enabledGroups.length > 0
      ? allDefs.filter((d) => enabledGroups.includes(d.group))
      : allDefs;
  const pool = eligible.length > 0 ? eligible : allDefs;
  const picked = pool[Math.floor(Math.random() * pool.length)];
  return createPowerUpCard(picked.type);
}

// ─── Event & Character Card Generators ───────────────────────────────────────

/** Creates a round-wide EventCard instance from the registry. */
export function createEventCard(type: EventCardType): EventCard {
  const def = EVENT_CARD_REGISTRY[type];
  return {
    id: uid('evt'),
    type: def.type,
    name: def.name,
    description: def.description,
    emoji: def.emoji,
  };
}

/** Draws a random EventCard for a round. */
export function drawRandomEventCard(): EventCard {
  const types = Object.values(EventCardType);
  const picked = types[Math.floor(Math.random() * types.length)];
  return createEventCard(picked);
}

/** Creates a visual CharacterCard instance from the registry. */
export function createCharacterCard(type: CharacterCardType): CharacterCard {
  const def = CHARACTER_CARD_REGISTRY[type];
  return {
    id: uid('char'),
    type: def.type,
    roleTarget: def.roleTarget,
    name: def.name,
    description: def.description,
    emoji: def.emoji,
    isSecret: def.isSecret,
  };
}

/**
 * Draws a random CharacterCard matching the target role ('JUDGE' | 'PLAYER').
 * Returns null if every candidate is excluded.
 */
export function drawRandomCharacterCard(
  roleTarget: 'JUDGE' | 'PLAYER',
  excludeTypes: CharacterCardType[] = [],
): CharacterCard | null {
  const candidates = Object.values(CHARACTER_CARD_REGISTRY).filter(
    (c) => c.roleTarget === roleTarget && !excludeTypes.includes(c.type),
  );
  if (candidates.length === 0) return null;
  const picked = candidates[Math.floor(Math.random() * candidates.length)];
  return createCharacterCard(picked.type);
}

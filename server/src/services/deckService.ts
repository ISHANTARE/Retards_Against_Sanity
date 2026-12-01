// =============================================================================
// deckService.ts — Deck Data Access & Logic
//
// Encapsulates querying and authoring Black/White card decks via Prisma.
// Decks contain strictly Black Cards and White Cards — power-ups, events,
// wild cards, and character cards are governed by room mods.
// =============================================================================

import { prisma } from '../db';
import type { DeckInfo } from '@ras/shared';

export interface CreateDeckInput {
  name: string;
  description?: string;
  authorId?: string;
  isPublic?: boolean;
  blackCards: Array<{ text: string; pickCount?: number }>;
  whiteCards: string[];
}

export interface UpdateDeckInput {
  name?: string;
  description?: string;
  isPublic?: boolean;
  blackCards?: Array<{ text: string; pickCount?: number }>;
  whiteCards?: string[];
}

/**
 * Counts occurrences of blanks in prompt text to determine default pickCount.
 * Matches sequences of 3+ underscores (e.g., "_______").
 */
export function detectPickCount(text: string): number {
  const matches = text.match(/_{3,}/g);
  if (!matches || matches.length <= 1) return 1;
  return matches.length;
}

/** Normalizes and deduplicates card lists on input. */
function normalizeDeckCards(
  blackCards: Array<{ text: string; pickCount?: number }>,
  whiteCards: string[],
) {
  const seenBlack = new Set<string>();
  const cleanBlack: Array<{ text: string; pickCount: number }> = [];
  for (const b of blackCards) {
    const trimmed = b.text.trim();
    if (!trimmed || seenBlack.has(trimmed)) continue;
    seenBlack.add(trimmed);
    const pick =
      typeof b.pickCount === 'number' && b.pickCount >= 1
        ? Math.floor(b.pickCount)
        : detectPickCount(trimmed);
    cleanBlack.push({ text: trimmed, pickCount: pick });
  }

  const seenWhite = new Set<string>();
  const cleanWhite: string[] = [];
  for (const w of whiteCards) {
    const trimmed = w.trim();
    if (!trimmed || seenWhite.has(trimmed)) continue;
    seenWhite.add(trimmed);
    cleanWhite.push(trimmed);
  }

  return { cleanBlack, cleanWhite };
}

export const deckService = {
  /**
   * Returns metadata for all official and public community decks.
   * Supports optional search query and official-only filtering.
   */
  async getPublicDecks(filters?: {
    search?: string;
    officialOnly?: boolean;
  }): Promise<DeckInfo[]> {
    const whereClause: any = filters?.officialOnly
      ? { isOfficial: true }
      : { OR: [{ isOfficial: true }, { isPublic: true }] };

    const decks = await prisma.deck.findMany({
      where: whereClause,
      include: {
        _count: {
          select: {
            blackCards: true,
            whiteCards: true,
          },
        },
        author: {
          select: { username: true },
        },
      },
      orderBy: [{ isOfficial: 'desc' }, { downloads: 'desc' }, { createdAt: 'desc' }],
    });

    let mapped: DeckInfo[] = decks.map((d) => ({
      id: d.id,
      name: d.name,
      description: d.description || '',
      isOfficial: d.isOfficial,
      isPublic: d.isPublic,
      blackCardCount: d._count.blackCards,
      whiteCardCount: d._count.whiteCards,
      authorName: d.author?.username,
    }));

    if (filters?.search && filters.search.trim().length > 0) {
      const q = filters.search.trim().toLowerCase();
      mapped = mapped.filter(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          d.description.toLowerCase().includes(q) ||
          d.id.toLowerCase().includes(q),
      );
    }

    return mapped;
  },

  /**
   * Retrieves a full deck by ID with all its black and white cards.
   * Used by the game engine when initializing room card pools.
   */
  async getDeckById(id: string) {
    return prisma.deck.findUnique({
      where: { id },
      include: {
        blackCards: true,
        whiteCards: true,
        author: {
          select: { id: true, username: true },
        },
      },
    });
  },

  /**
   * Creates a new custom deck with black and white cards in a single transaction.
   */
  async createDeck(input: CreateDeckInput) {
    const { name, description, authorId, isPublic = false, blackCards, whiteCards } = input;
    const { cleanBlack, cleanWhite } = normalizeDeckCards(blackCards, whiteCards);

    return prisma.deck.create({
      data: {
        name,
        description: description || '',
        authorId: authorId || null,
        isPublic,
        isOfficial: false,
        blackCards: {
          create: cleanBlack.map((b) => ({
            text: b.text,
            pickCount: b.pickCount,
          })),
        },
        whiteCards: {
          create: cleanWhite.map((text) => ({
            text,
          })),
        },
      },
      include: {
        _count: {
          select: {
            blackCards: true,
            whiteCards: true,
          },
        },
      },
    });
  },

  /**
   * Updates an existing custom deck. Prohibits modifying official decks.
   */
  async updateDeck(id: string, input: UpdateDeckInput) {
    const existing = await prisma.deck.findUnique({ where: { id } });
    if (!existing) return { status: 'NOT_FOUND' as const };
    if (existing.isOfficial) return { status: 'FORBIDDEN_OFFICIAL' as const };

    const updated = await prisma.$transaction(async (tx) => {
      if (input.blackCards !== undefined && input.whiteCards !== undefined) {
        const { cleanBlack, cleanWhite } = normalizeDeckCards(
          input.blackCards,
          input.whiteCards,
        );
        await tx.blackCard.deleteMany({ where: { deckId: id } });
        await tx.whiteCard.deleteMany({ where: { deckId: id } });

        if (cleanBlack.length > 0) {
          await tx.blackCard.createMany({
            data: cleanBlack.map((b) => ({
              deckId: id,
              text: b.text,
              pickCount: b.pickCount,
            })),
          });
        }
        if (cleanWhite.length > 0) {
          await tx.whiteCard.createMany({
            data: cleanWhite.map((text) => ({
              deckId: id,
              text,
            })),
          });
        }
      }

      return tx.deck.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.isPublic !== undefined ? { isPublic: Boolean(input.isPublic) } : {}),
        },
        include: {
          _count: {
            select: {
              blackCards: true,
              whiteCards: true,
            },
          },
        },
      });
    });

    return { status: 'OK' as const, deck: updated };
  },

  /**
   * Publishes a user's custom deck to the public library.
   */
  async publishDeck(id: string) {
    const deck = await prisma.deck.findUnique({ where: { id } });
    if (!deck) return null;

    return prisma.deck.update({
      where: { id },
      data: { isPublic: true },
    });
  },

  /**
   * Deletes a custom deck. Prohibits deletion of official system decks.
   */
  async deleteDeck(id: string): Promise<boolean> {
    const deck = await prisma.deck.findUnique({ where: { id } });
    if (!deck || deck.isOfficial) return false;

    await prisma.deck.delete({ where: { id } });
    return true;
  },
};

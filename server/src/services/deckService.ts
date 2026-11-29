// =============================================================================
// deckService.ts — Deck Data Access & Logic
//
// Encapsulates querying and authoring decks and cards via Prisma.
// Conforms to the data contracts defined in @ras/shared.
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

/**
 * Counts occurrences of blanks in prompt text to determine default pickCount.
 * Matches sequences of 3+ underscores (e.g., "_______").
 */
export function detectPickCount(text: string): number {
  const matches = text.match(/_{3,}/g);
  if (!matches || matches.length <= 1) return 1;
  return matches.length;
}

export const deckService = {
  /**
   * Returns metadata for all official and public community decks.
   * Conforms to the shared DeckInfo interface for lobby deck pickers.
   */
  async getPublicDecks(): Promise<DeckInfo[]> {
    const decks = await prisma.deck.findMany({
      where: {
        OR: [{ isOfficial: true }, { isPublic: true }],
      },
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

    return decks.map((d) => ({
      id: d.id,
      name: d.name,
      description: d.description || '',
      isOfficial: d.isOfficial,
      isPublic: d.isPublic,
      blackCardCount: d._count.blackCards,
      whiteCardCount: d._count.whiteCards,
      authorName: d.author?.username,
    }));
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

    return prisma.deck.create({
      data: {
        name,
        description: description || '',
        authorId: authorId || null,
        isPublic,
        isOfficial: false,
        blackCards: {
          create: blackCards.map((b) => ({
            text: b.text.trim(),
            pickCount: b.pickCount ?? detectPickCount(b.text),
          })),
        },
        whiteCards: {
          create: whiteCards.map((w) => ({
            text: w.trim(),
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

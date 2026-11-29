// =============================================================================
// decks.ts — Deck Management REST Endpoints
//
// Exposes CRUD operations for official and community card decks.
// =============================================================================

import { Router, Request, Response } from 'express';
import { deckService } from '../services/deckService';

export const decksRouter = Router();

/**
 * GET /api/decks
 * Returns all official and public community decks with card counts.
 */
decksRouter.get('/', async (_req: Request, res: Response) => {
  try {
    const decks = await deckService.getPublicDecks();
    res.json({ success: true, decks });
  } catch (err: any) {
    console.error('Error fetching decks:', err);
    res.status(500).json({ success: false, error: 'Failed to fetch decks' });
  }
});

/**
 * GET /api/decks/:id
 * Returns a single deck with its full list of black and white cards.
 */
decksRouter.get('/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const deck = await deckService.getDeckById(id);
    if (!deck) {
      res.status(404).json({ success: false, error: 'Deck not found' });
      return;
    }
    res.json({ success: true, deck });
  } catch (err: any) {
    console.error(`Error fetching deck ${req.params.id}:`, err);
    res.status(500).json({ success: false, error: 'Failed to fetch deck' });
  }
});

/**
 * POST /api/decks
 * Creates a new custom deck with white and black cards.
 */
decksRouter.post('/', async (req: Request, res: Response) => {
  try {
    const { name, description, authorId, isPublic, blackCards, whiteCards } = req.body;

    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      res.status(400).json({ success: false, error: 'Deck name is required' });
      return;
    }

    if (!Array.isArray(blackCards) || !Array.isArray(whiteCards)) {
      res.status(400).json({ success: false, error: 'blackCards and whiteCards must be arrays' });
      return;
    }

    if (blackCards.length === 0 && whiteCards.length === 0) {
      res.status(400).json({ success: false, error: 'Deck cannot be empty' });
      return;
    }

    const created = await deckService.createDeck({
      name: name.trim(),
      description,
      authorId,
      isPublic: Boolean(isPublic),
      blackCards,
      whiteCards,
    });

    res.status(201).json({ success: true, deck: created });
  } catch (err: any) {
    console.error('Error creating deck:', err);
    res.status(500).json({ success: false, error: 'Failed to create deck' });
  }
});

/**
 * POST /api/decks/:id/publish
 * Publishes a private custom deck to the public library.
 */
decksRouter.post('/:id/publish', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const published = await deckService.publishDeck(id);
    if (!published) {
      res.status(404).json({ success: false, error: 'Deck not found' });
      return;
    }
    res.json({ success: true, deck: published });
  } catch (err: any) {
    console.error(`Error publishing deck ${req.params.id}:`, err);
    res.status(500).json({ success: false, error: 'Failed to publish deck' });
  }
});

/**
 * DELETE /api/decks/:id
 * Deletes a custom deck (official decks cannot be deleted).
 */
decksRouter.delete('/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const deleted = await deckService.deleteDeck(id);
    if (!deleted) {
      res.status(400).json({ success: false, error: 'Cannot delete deck (either not found or is an official deck)' });
      return;
    }
    res.json({ success: true, message: 'Deck deleted successfully' });
  } catch (err: any) {
    console.error(`Error deleting deck ${req.params.id}:`, err);
    res.status(500).json({ success: false, error: 'Failed to delete deck' });
  }
});

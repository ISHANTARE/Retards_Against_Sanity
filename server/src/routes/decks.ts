// =============================================================================
// decks.ts — Deck Management REST Endpoints
//
// Exposes CRUD operations for official and community Black/White card decks.
// Enforces that decks strictly contain Black Cards and White Cards only.
// =============================================================================

import { Router, Request, Response, NextFunction } from 'express';
import { CreateDeckBodySchema, UpdateDeckBodySchema } from '@ras/shared';
import { deckService } from '../services/deckService';

export const decksRouter = Router();

/**
 * Deck writes have no authentication yet (accounts come with the login work),
 * so anyone could edit or delete anyone's deck. Until then they are switched
 * off in production unless ALLOW_UNAUTHENTICATED_DECK_WRITES=true.
 */
function requireDeckWritesEnabled(_req: Request, res: Response, next: NextFunction) {
  const allowed =
    process.env.NODE_ENV !== 'production' ||
    process.env.ALLOW_UNAUTHENTICATED_DECK_WRITES === 'true';
  if (!allowed) {
    res.status(503).json({
      success: false,
      error: 'Deck editing is disabled until accounts are available.',
    });
    return;
  }
  next();
}

decksRouter.post('/', requireDeckWritesEnabled);
decksRouter.put('/:id', requireDeckWritesEnabled);
decksRouter.post('/:id/publish', requireDeckWritesEnabled);
decksRouter.delete('/:id', requireDeckWritesEnabled);

/** Validates blackCards and whiteCards arrays cleanly. */
function validateDeckCardArrays(blackCards: unknown, whiteCards: unknown): string | null {
  if (!Array.isArray(blackCards) || !Array.isArray(whiteCards)) {
    return 'blackCards and whiteCards must be arrays';
  }

  for (const card of blackCards) {
    if (!card || typeof card !== 'object' || typeof (card as any).text !== 'string') {
      return 'Each blackCard must be an object with a string text field';
    }
    if ((card as any).text.trim().length === 0) {
      return 'Black card text cannot be empty';
    }
  }

  for (const text of whiteCards) {
    if (typeof text !== 'string' || text.trim().length === 0) {
      return 'Each whiteCard must be a non-empty string';
    }
  }

  if (blackCards.length === 0 && whiteCards.length === 0) {
    return 'Deck cannot be empty';
  }

  return null;
}

/**
 * GET /api/decks
 * Returns all official and public community decks with card counts.
 * Optional query params: ?search=...&officialOnly=true
 */
decksRouter.get('/', async (req: Request, res: Response) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const officialOnly = req.query.officialOnly === 'true';
    const decks = await deckService.getPublicDecks({ search, officialOnly });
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
 * Creates a new custom deck with strictly black and white cards.
 */
decksRouter.post('/', async (req: Request, res: Response) => {
  try {
    const {
      name,
      blackCards,
      whiteCards,
      customPowerups,
      powerUps,
    } = req.body ?? {};

    if (customPowerups !== undefined || powerUps !== undefined) {
      res.status(400).json({
        success: false,
        error:
          'Card decks can only contain blackCards and whiteCards; power-ups are governed by room mods.',
      });
      return;
    }

    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      res.status(400).json({ success: false, error: 'Deck name is required' });
      return;
    }

    const validationError = validateDeckCardArrays(blackCards, whiteCards);
    if (validationError) {
      res.status(400).json({ success: false, error: validationError });
      return;
    }

    // Size and length limits (card text ≤ 300 chars, ≤ 2000 black / 5000 white cards).
    const parsed = CreateDeckBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Deck exceeds size or length limits' });
      return;
    }

    const created = await deckService.createDeck({
      name: parsed.data.name,
      description: parsed.data.description,
      // authorId will come from the logged-in session once accounts exist.
      // Never trust one sent in the request body.
      authorId: undefined,
      isPublic: Boolean(parsed.data.isPublic),
      blackCards: parsed.data.blackCards,
      whiteCards: parsed.data.whiteCards,
    });

    res.status(201).json({ success: true, deck: created });
  } catch (err: any) {
    console.error('Error creating deck:', err);
    res.status(500).json({ success: false, error: 'Failed to create deck' });
  }
});

/**
 * PUT /api/decks/:id
 * Updates a custom deck (official decks cannot be edited).
 */
decksRouter.put('/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const { name, description, isPublic, blackCards, whiteCards, customPowerups, powerUps } =
      req.body;

    if (customPowerups !== undefined || powerUps !== undefined) {
      res.status(400).json({
        success: false,
        error:
          'Card decks can only contain blackCards and whiteCards; power-ups are governed by room mods.',
      });
      return;
    }

    if (name !== undefined && (typeof name !== 'string' || name.trim().length === 0)) {
      res.status(400).json({ success: false, error: 'Deck name cannot be empty' });
      return;
    }

    if (blackCards !== undefined || whiteCards !== undefined) {
      const validationError = validateDeckCardArrays(blackCards, whiteCards);
      if (validationError) {
        res.status(400).json({ success: false, error: validationError });
        return;
      }
    }

    if (!UpdateDeckBodySchema.safeParse(req.body).success) {
      res.status(400).json({ success: false, error: 'Deck exceeds size or length limits' });
      return;
    }

    const result = await deckService.updateDeck(id, {
      name,
      description,
      isPublic,
      blackCards,
      whiteCards,
    });

    if (result.status === 'NOT_FOUND') {
      res.status(404).json({ success: false, error: 'Deck not found' });
      return;
    }
    if (result.status === 'FORBIDDEN_OFFICIAL') {
      res.status(400).json({ success: false, error: 'Official decks cannot be modified' });
      return;
    }

    res.json({ success: true, deck: result.deck });
  } catch (err: any) {
    console.error(`Error updating deck ${req.params.id}:`, err);
    res.status(500).json({ success: false, error: 'Failed to update deck' });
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
      res.status(400).json({
        success: false,
        error: 'Cannot delete deck (either not found or is an official deck)',
      });
      return;
    }
    res.json({ success: true, message: 'Deck deleted successfully' });
  } catch (err: any) {
    console.error(`Error deleting deck ${req.params.id}:`, err);
    res.status(500).json({ success: false, error: 'Failed to delete deck' });
  }
});

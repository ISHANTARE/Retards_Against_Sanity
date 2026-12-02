// =============================================================================
// vanilla-game.spec.ts — Three people play a whole vanilla game in three
// separate browser contexts: create, join by link, change settings, play every
// round (each person judges once), see the results, finish, play again.
// =============================================================================

import { expect, test, type Page } from '@playwright/test';

const ROUNDS = 3;

async function createRoom(page: Page, name: string): Promise<string> {
  await page.goto('/');
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Create room' }).click();
  await page.waitForURL(/\/room\/[A-Z0-9]{4}$/);
  return page.url().split('/').pop()!;
}

async function joinRoom(page: Page, code: string, name: string) {
  await page.goto(`/room/${code}`);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Join game' }).click();
  await expect(page.getByText('Waiting for the host to start the game.')).toBeVisible();
}

/** Plays your hand: taps cards until the play button is enabled, then plays. */
async function playCards(page: Page) {
  const hand = page.getByRole('region', { name: 'Your hand' });
  const play = page.getByRole('button', { name: /^Play (this card|\d cards)$/ });
  const cards = hand.getByRole('button').filter({ hasNotText: /^Play/ });
  for (let i = 0; !(await play.isEnabled()); i++) {
    await cards.nth(i).click();
  }
  await play.click();
  // The hand goes away. (The last player to answer skips straight to judging,
  // so "Your answer is in." isn't guaranteed to appear.)
  await expect(hand).toBeHidden();
}

/** As the judge: try the first answer in the prompt, then crown it. */
async function judge(page: Page) {
  const answers = page.getByRole('region', { name: 'Answers' });
  await answers.getByRole('button').first().click();
  await page.getByRole('button', { name: 'Crown this answer' }).click();
}

test('three players play a full vanilla game', async ({ browser }) => {
  const contexts = await Promise.all([1, 2, 3].map(() => browser.newContext()));
  const [ana, ben, cy] = await Promise.all(contexts.map((c) => c.newPage()));
  const players = [ana, ben, cy];

  // ── Lobby ────────────────────────────────────────────────────────────────
  const code = await createRoom(ana, 'Ana');
  await expect(ana.getByText('Waiting for 2 more players (3 needed).')).toBeVisible();
  await joinRoom(ben, code, 'Ben');
  await joinRoom(cy, code, 'Cy');

  // The host's settings change reaches everyone.
  await ana.getByLabel('Rounds').selectOption(String(ROUNDS));
  await expect(cy.getByLabel('Rounds')).toHaveValue(String(ROUNDS));

  await ana.getByRole('button', { name: 'Start game' }).click();

  // ── Rounds ───────────────────────────────────────────────────────────────
  const judgeText = 'You’re the judge this round.';
  for (let round = 1; round <= ROUNDS; round++) {
    for (const p of players) {
      await expect(p.getByText(`Round ${round} of ${ROUNDS}`)).toBeVisible({ timeout: 15_000 });
    }

    const roles = await Promise.all(players.map((p) => p.getByText(judgeText).isVisible()));
    expect(roles.filter(Boolean)).toHaveLength(1);
    const judgePage = players[roles.indexOf(true)];

    // Round 1: one player's page reloads while choosing. Owner rule: they're
    // back in time, so they still get to play this round.
    if (round === 1) {
      const refresher = players.find((p) => p !== judgePage)!;
      await refresher.reload();
      await expect(refresher.getByRole('region', { name: 'Your hand' })).toBeVisible();
    }

    for (const p of players) {
      if (p !== judgePage) await playCards(p);
    }

    await judge(judgePage);
    for (const p of players) {
      await expect(p.getByText(/takes the round\./)).toBeVisible();
    }
  }

  // ── Game over ────────────────────────────────────────────────────────────
  for (const p of players) {
    await expect(p.getByText('Game over')).toBeVisible({ timeout: 15_000 });
    await expect(p.getByRole('heading', { name: /wins|tie/ })).toBeVisible();
  }

  // Everyone judged exactly once, so the three round wins add up to 3 points.
  const scores = await ana.locator('ol li span.text-2xl').allInnerTexts();
  expect(scores.map(Number).reduce((a, b) => a + b, 0)).toBe(ROUNDS);

  // ── Play again ───────────────────────────────────────────────────────────
  await ana.getByRole('button', { name: 'Play again' }).click();
  for (const p of players) {
    await expect(p.getByRole('heading', { name: 'Game settings' })).toBeVisible();
  }

  await Promise.all(contexts.map((c) => c.close()));
});

test('a refresh keeps your seat in the lobby', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const code = await createRoom(page, 'Dee');
  await page.reload();
  await expect(page.getByText(code, { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Dee (you)')).toBeVisible();
  await context.close();
});

test('an unknown room code explains what happened', async ({ page }) => {
  await page.goto('/room/ZZZZ');
  await page.getByLabel('Your name').fill('Eve');
  await page.getByRole('button', { name: 'Join game' }).click();
  await expect(page.getByText('There’s no room ZZZZ.')).toBeVisible();
});

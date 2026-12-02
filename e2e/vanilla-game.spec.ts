// =============================================================================
// vanilla-game.spec.ts — Three people play a whole vanilla game in three
// separate browser contexts: create, join by link, change settings, play every
// round (each person judges once), see the results, finish, play again.
// =============================================================================

import { expect, test, type Page } from '@playwright/test';

const ROUNDS = 3;

async function createRoom(page: Page, name: string): Promise<string> {
  await page.goto('/');
  await page.getByLabel('Hello my name is').fill(name);
  await page.getByRole('button', { name: 'Create room' }).click();
  await page.waitForURL(/\/room\/[A-Z0-9]{4}$/);
  return page.url().split('/').pop()!;
}

async function joinRoom(page: Page, code: string, name: string) {
  await page.goto(`/room/${code}`);
  await page.getByLabel('Hello my name is').fill(name);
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

/** Picks cards, then flicks the last one up instead of pressing Play (M6). */
async function flickCards(page: Page) {
  const hand = page.getByRole('region', { name: 'Your hand' });
  const play = page.getByRole('button', { name: /^Play (this card|\d cards)$/ });
  const cards = hand.getByRole('button').filter({ hasNotText: /^Play/ });
  let i = 0;
  for (; !(await play.isEnabled()); i++) await cards.nth(i).click();
  const box = (await cards.nth(i - 1).boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, box.y - 40, { steps: 5 });
  await page.mouse.move(x, box.y - 180, { steps: 5 });
  await page.mouse.up();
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
  await ana.getByLabel('Rounds', { exact: true }).selectOption(String(ROUNDS));
  await expect(cy.getByLabel('Rounds', { exact: true })).toHaveValue(String(ROUNDS));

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
  await page.getByLabel('Hello my name is').fill('Eve');
  await page.getByRole('button', { name: 'Join game' }).click();
  await expect(page.getByText('There’s no room ZZZZ.')).toBeVisible();
});

test('a TV screen shows the table, never a hand', async ({ browser }) => {
  const contexts = await Promise.all([1, 2, 3, 4].map(() => browser.newContext()));
  const [host, b, c, tv] = await Promise.all(contexts.map((ctx) => ctx.newPage()));
  const players = [host, b, c];

  const code = await createRoom(host, 'Tia');
  await tv.goto(`/tv/${code}`);
  await expect(tv.getByText('Join on your phone')).toBeVisible();
  await joinRoom(b, code, 'Uma');
  await joinRoom(c, code, 'Vic');
  // The TV isn't a player: three names, and the host still sees three.
  await expect(tv.getByRole('region', { name: 'Players' }).getByRole('listitem')).toHaveCount(3);
  await expect(tv.getByText('Waiting for Tia to start the game.')).toBeVisible();

  await host.getByRole('button', { name: 'Start game' }).click();
  await expect(tv.getByText(/is the judge\./)).toBeVisible({ timeout: 15_000 });
  await expect(tv.getByText('0 of 2 answers in.')).toBeVisible();
  await expect(tv.getByRole('region', { name: 'Your hand' })).toHaveCount(0);

  const roles = await Promise.all(players.map((p) => p.getByText('You’re the judge this round.').isVisible()));
  const judgePage = players[roles.indexOf(true)];
  const [first, second] = players.filter((p) => p !== judgePage);
  await flickCards(first);
  await playCards(second);

  // The answers appear on the TV for everyone to read.
  await expect(tv.getByText(/is reading the answers\./)).toBeVisible({ timeout: 15_000 });
  await expect(tv.getByRole('list', { name: 'Answers' }).getByRole('listitem')).toHaveCount(2);
  await judge(judgePage);
  await expect(tv.getByText(/takes the round\./)).toBeVisible();

  await Promise.all(contexts.map((ctx) => ctx.close()));
});

test('a modded round: the Traitor and an Unhinged Debate', async ({ browser }) => {
  const contexts = await Promise.all([1, 2, 3].map(() => browser.newContext()));
  const players = await Promise.all(contexts.map((c) => c.newPage()));
  const [host, b, c] = players;

  const code = await createRoom(host, 'Hosty');
  await joinRoom(b, code, 'Bee');
  await joinRoom(c, code, 'Cee');
  await host.getByLabel('Rounds', { exact: true }).selectOption('3');
  // Settings round-trip through the server, so click and wait for the box to tick.
  await host.getByRole('checkbox', { name: /The Traitor/ }).click();
  await expect(host.getByRole('checkbox', { name: /The Traitor/ })).toBeChecked();
  await host.getByRole('checkbox', { name: /Unhinged Debate/ }).click();
  await expect(host.getByRole('checkbox', { name: /Unhinged Debate/ })).toBeChecked();
  await expect(b.getByRole('checkbox', { name: /Unhinged Debate/ })).toBeChecked();
  await host.getByRole('button', { name: 'Start game' }).click();

  for (const p of players) await expect(p.getByText('Round 1 of 3')).toBeVisible({ timeout: 15_000 });
  const roles = await Promise.all(players.map((p) => p.getByText('You’re the judge this round.').isVisible()));
  const judge = players[roles.indexOf(true)];
  // Exactly one non-judge sees the secret Traitor role.
  const secret = await Promise.all(players.map((p) => p.getByText(/Secret role: The Traitor/).isVisible()));
  expect(secret.filter(Boolean)).toHaveLength(1);

  for (const p of players) if (p !== judge) await playCards(p);

  // A non-judge accuses someone while the judge deliberates.
  const accuser = players.find((p) => p !== judge)!;
  const select = accuser.getByRole('combobox');
  await select.selectOption({ index: 1 });

  await judge.getByRole('region', { name: 'Answers' }).getByRole('button').first().click();
  await judge.getByRole('button', { name: 'Crown this answer' }).click();

  // Unhinged Debate: everyone else argues; the judge keeps the pick.
  for (const p of players) if (p !== judge) await expect(p.getByText(/Argue against it!/)).toBeVisible();
  await judge.getByRole('button', { name: 'Keep my pick' }).click();

  for (const p of players) {
    await expect(p.getByText(/takes the round\./)).toBeVisible();
    await expect(p.getByText(/The Traitor was/)).toBeVisible();
  }
  await Promise.all(contexts.map((ctx) => ctx.close()));
});

test('a dropped or slow connection keeps your seat', async ({ browser }) => {
  const contexts = await Promise.all([1, 2, 3].map(() => browser.newContext()));
  const players = await Promise.all(contexts.map((c) => c.newPage()));
  const names = ['Hal', 'Ivy', 'Jo'];
  const [host] = players;
  const lost = 'Connection lost. Reconnecting…';

  const code = await createRoom(host, names[0]);
  await joinRoom(players[1], code, names[1]);
  await joinRoom(players[2], code, names[2]);
  await host.getByLabel('Rounds', { exact: true }).selectOption(String(ROUNDS));
  await expect(players[2].getByLabel('Rounds', { exact: true })).toHaveValue(String(ROUNDS));
  await host.getByRole('button', { name: 'Start game' }).click();

  const startOf = async (round: number) => {
    for (const p of players) await expect(p.getByText(`Round ${round} of ${ROUNDS}`)).toBeVisible({ timeout: 15_000 });
    const roles = await Promise.all(players.map((p) => p.getByText('You’re the judge this round.').isVisible()));
    expect(roles.filter(Boolean)).toHaveLength(1);
    return players[roles.indexOf(true)];
  };
  const finishRound = async (judgePage: Page) => {
    for (const p of players) if (p !== judgePage) await playCards(p);
    await judge(judgePage);
    for (const p of players) await expect(p.getByText(/takes the round\./)).toBeVisible();
  };

  // ── Round 1: someone (not the host, not the judge) loses their network ──
  let judgePage = await startOf(1);
  const v = players.findIndex((p, i) => i > 0 && p !== judgePage);
  const [victim, victimNet, victimName] = [players[v], contexts[v], names[v]];
  const victimRow = host.getByRole('region', { name: 'Players' }).getByRole('listitem').filter({ hasText: victimName });

  await victimNet.setOffline(true);
  await expect(victim.getByText(lost)).toBeVisible();
  await expect(victimRow.getByText('Offline')).toBeVisible();
  await victimNet.setOffline(false);
  // Back at once (no backoff wait), seat and hand intact.
  await expect(victim.getByText(lost)).toBeHidden({ timeout: 3_000 });
  await expect(victimRow.getByText('Offline')).toHaveCount(0);
  await expect(victim.getByRole('region', { name: 'Your hand' })).toBeVisible();
  await finishRound(judgePage);

  // ── Round 2: a flaky connection drops four times in a row ───────────────
  judgePage = await startOf(2);
  for (let i = 0; i < 4; i++) {
    await victimNet.setOffline(true);
    await victim.waitForTimeout(150);
    await victimNet.setOffline(false);
    await victim.waitForTimeout(150);
  }
  await expect(victim.getByText(lost)).toBeHidden({ timeout: 5_000 });
  await expect(victimRow.getByText('Offline')).toHaveCount(0);
  await expect(host.getByRole('region', { name: 'Players' }).getByRole('listitem')).toHaveCount(3);
  await finishRound(judgePage);

  // ── Round 3: the page reloads on a slow connection (≈ slow 3G) ──────────
  judgePage = await startOf(3);
  const cdp = await victimNet.newCDPSession(victim);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 400,
    downloadThroughput: 50_000,
    uploadThroughput: 50_000,
  });
  const reloadStarted = Date.now();
  await victim.reload();
  await expect(victim.getByText(`Round 3 of ${ROUNDS}`)).toBeVisible({ timeout: 60_000 });
  console.log(`slow reload + rejoin: ${Date.now() - reloadStarted} ms`);
  await finishRound(judgePage);

  for (const p of players) await expect(p.getByText('Game over')).toBeVisible({ timeout: 15_000 });
  await Promise.all(contexts.map((c) => c.close()));
});

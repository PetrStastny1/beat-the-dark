import { expect, test } from '@playwright/test';
import { type Puzzle, evaluate } from '../src/game/logic/torchlight.ts';
import historicalV1 from '../src/game/storage/fixtures/save-v1-4981457.json' with { type: 'json' };
import { expectNoErrors, levels, playLessons, saveWith, seedSave, solve, watchConsole } from './helpers.ts';

const coach = '.coach';
const tile = (c: number) => `.tile[data-cell="${c}"]`;

test('a new player lands in the first lesson: one sentence, a board and a hand, nothing else', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('./');
  await expect(page.locator('.screen.play.lesson')).toBeVisible();
  await expect(page.locator(coach)).toHaveText('Put one stone on each color.');
  await expect(page.locator('.board.teaching')).toBeVisible();
  for (const noise of ['.tools', '.side', '.flames-chip', '.checklist', '.coins']) await expect(page.locator(`.play ${noise}`).first()).toBeHidden();
  await expect(page.locator('.torch')).toHaveCount(0);
  const started = Date.now();
  await playLessons(page);
  expect(Date.now() - started).toBeLessThan(60_000);
  await expect(page.locator('.learned .rule-item')).toHaveCount(3);
  await page.locator('.learned [data-act=next]').click();
  await expect(page.locator('.bar .mid span')).toHaveText('Level 6 of 10');
  await expect(page.locator('.tool[data-act=hint]:visible')).toBeVisible();
  await expectNoErrors(errors);
});

test('lesson 1 keeps one stone per color: a tap elsewhere on the color moves it', async ({ page }) => {
  await page.goto('./');
  const { zones } = levels[0].levels[0];
  const [a, b] = zones.flatMap((z, c) => (z === 1 ? [c] : []));
  await page.locator(tile(a)).click();
  await page.locator(tile(b)).click();
  await expect(page.locator('.tile.seal')).toHaveCount(1);
  await expect(page.locator(tile(b))).toHaveClass(/seal/);
});

test('lesson 2 answers only under the hand, then crosses out the neighbours and explains a refusal', async ({ page }) => {
  await page.goto('./');
  await solve(page, 0, 0);
  await expect(page.locator(coach)).toContainText("can't touch");
  await page.locator(tile(15)).click();
  await expect(page.locator(coach)).toContainText('where the hand points');
  await expect(page.locator('.tile.seal')).toHaveCount(0);
  await page.locator(tile(1)).click();
  await expect(page.locator('.tile.closed')).toHaveCount(5);
  await expect(page.locator(coach)).toContainText('only one free tile');
  await page.locator(tile(4)).click();
  await expect(page.locator(coach)).toHaveText('The stones would touch here.');
  await expect(page.locator('.tile.seal')).toHaveCount(1);
});

test('a wrong stone in a lesson shows the dark it makes and goes back by itself', async ({ page }) => {
  await page.goto('./');
  await solve(page, 0, 0);
  await expect(page.locator(coach)).toContainText("can't touch");
  await solve(page, 0, 1);
  await expect(page.locator(coach)).toContainText('Torches give light');
  // The mistake on purpose: the two tiles behind the stone go dark, then the hand moves on.
  await page.locator(tile(0)).click();
  await expect(page.locator('.tile.dark')).toHaveCount(2);
  await expect(page.locator(coach)).toContainText('blocked the light');
  await expect(page.locator(coach)).toContainText('last tile');
  await page.locator(tile(2)).click();
  await expect(page.locator('.tile.dark')).toHaveCount(0);
  // The player's own mistake on the other color.
  await page.locator(tile(6)).click();
  await expect(page.locator(coach)).toContainText('leaves a tile dark');
  await expect(page.locator(tile(6))).not.toHaveClass(/seal/, { timeout: 5000 });
  await page.locator(tile(8)).click();
  await expect(page.locator('.bar .mid span')).toHaveText('4 of 5');
});

test('a stone can be dragged along its color; a double click does not take it back', async ({ page }) => {
  await page.goto('./');
  await solve(page, 0, 0);
  await expect(page.locator(coach)).toContainText("can't touch");
  await solve(page, 0, 1);
  await expect(page.locator(coach)).toContainText('Torches give light');
  await page.locator(tile(0)).click();
  await expect(page.locator(coach)).toContainText('last tile');
  const [from, to] = [(await page.locator(tile(0)).boundingBox())!, (await page.locator(tile(2)).boundingBox())!];
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator(tile(2))).toHaveClass(/seal/);
  await expect(page.locator('.tile.dark')).toHaveCount(0);
  await seedSave(page, afterLessons());
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  const first = levels[0].levels[5].seals[1];
  await page.locator(tile(first)).dblclick();
  await expect(page.locator(tile(first))).toHaveClass(/seal/);
});

test('a player who does nothing in a lesson gets the hand and the reason', async ({ page }) => {
  await page.goto('./');
  await solve(page, 0, 0);
  await expect(page.locator(coach)).toContainText("can't touch");
  await page.locator(tile(1)).click();
  await expect(page.locator('.board.teaching')).toHaveCount(0);
  await expect(page.locator('.board.teaching')).toHaveCount(1, { timeout: 9000 });
  await expect(page.locator(coach)).toHaveText('This color has only one free tile left.');
  await expect(page.locator(coach)).toHaveCSS('opacity', '1');
});

for (const width of [390, 360])
  test(`cells are at least 44 px on a 7x7 board (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 360 ? 740 : 844 });
    await seedSave(page, saveWith([0, 1]));
    await page.goto('./');
    await page.locator('[data-act=daily]').click();
    await expect(page.locator('.tile')).toHaveCount(49);
    const box = await page.locator('.tile').first().boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
  });

test('a wrong seal the board does not reveal still costs a flame when it is taken back', async ({ page }) => {
  // The first campaign level with a wrong tile whose seal breaks no visible rule.
  const quietTile = (p: Puzzle) =>
    p.zones.findIndex((z, c) => {
      if (z < 0 || p.seals.includes(c)) return false;
      const ev = evaluate(p, new Set([c]));
      return ev.clashing.size === 0 && ev.doomed.size === 0 && ev.torchState.every((s) => s !== 'under');
    });
  // The lessons cost nothing for trying, so the search starts after them.
  const level = levels[0].levels.findIndex((p, i) => i >= 5 && quietTile(p as Puzzle) >= 0);
  expect(level).toBeGreaterThanOrEqual(0);
  const quiet = quietTile(levels[0].levels[level] as Puzzle);
  const seeded = saveWith([]);
  for (let l = 0; l < level; l++) (seeded.progress.solved as Record<string, number>)[`antechamber/${l}`] = 3;
  await seedSave(page, seeded);
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  await expect(page.locator('.screen.play')).toBeVisible();
  if (await page.locator('.sheet.intro').isVisible()) await page.locator('.sheet.intro [data-act=close]').click();
  const tile = page.locator(`.tile[data-cell="${quiet}"]`);
  await tile.click();
  await expect(tile).toHaveClass(/seal/);
  await expect(page.locator('.flames-chip .fl.on')).toHaveCount(3);
  await page.waitForTimeout(400);
  await tile.click();
  await expect(page.locator('.flames-chip .fl.on')).toHaveCount(2);
  // Trial and error keeps costing: no floor at one flame.
  for (let k = 0; k < 3; k++) {
    await tile.click();
    // A second tap right away counts as a double click and is ignored.
    await page.waitForTimeout(400);
    await tile.click();
  }
  await expect(page.locator('.flames-chip .fl.on')).toHaveCount(0);
  await solve(page, 0, level);
  await expect(page.locator('.sheet.solved')).toBeVisible();
  await expect(page.locator('.edition')).not.toHaveClass(/gold/);
  await expect(page.locator('.edition')).toContainText('4 mistakes');
});

/** A save with the lessons done, so Continue opens the first real level. */
function afterLessons() {
  const seeded = saveWith([]);
  for (let l = 0; l < 5; l++) (seeded.progress.solved as Record<string, number>)[`antechamber/${l}`] = 3;
  return seeded;
}

test('a stone that leaves the dark costs a flame and says why; undo takes back the stone, not the flame', async ({ page }) => {
  await seedSave(page, afterLessons());
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  const first = levels[0].levels[5] as Puzzle;
  const wrong = first.zones.findIndex((_, c) => !first.seals.includes(c) && evaluate(first, new Set([c])).doomed.size > 0);
  await page.locator(tile(wrong)).click();
  await expect(page.locator('.flames-chip .fl.on')).toHaveCount(2);
  await expect(page.locator(coach)).toContainText('leaves a tile dark');
  await page.locator('.tool[data-act=undo]:visible').click();
  await expect(page.locator(tile(wrong))).not.toHaveClass(/seal/);
  await expect(page.locator('.flames-chip .fl.on')).toHaveCount(2);
  await expect(page.locator(coach)).toContainText('One stone on each color');
});

test('a tile next to a stone takes no stone and costs nothing', async ({ page }) => {
  await seedSave(page, afterLessons());
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  await page.locator(tile(levels[0].levels[5].seals[1])).click();
  const closed = page.locator('.tile.closed').first();
  await closed.click();
  await expect(page.locator(coach)).toHaveText('The stones would touch here.');
  await expect(page.locator('.tile.seal')).toHaveCount(1);
  await expect(page.locator('.flames-chip .fl.on')).toHaveCount(3);
  await expect(page.locator('.tool[data-act=undo]:visible')).toBeEnabled();
});

test('progress survives a reload', async ({ page }) => {
  await page.goto('./');
  await solve(page, 0, 0);
  await expect(page.locator('.bar .mid span')).toHaveText('2 of 5');
  await page.reload();
  await expect(page.locator('.screen.home')).toBeVisible();
  await expect(page.locator('[data-act=continue]')).toContainText('2/10');
});

test('a save from the first build (commit 4981457) keeps its progress and is backed up', async ({ page }) => {
  const errors = watchConsole(page);
  await seedSave(page, historicalV1);
  await page.goto('./');
  await expect(page.locator('[data-act=continue]')).toContainText('3/10');
  await expect(page.locator('[data-coins]:visible').first()).toContainText('310');
  expect(await page.evaluate(() => localStorage.getItem('knot-grid:save.backup'))).toBe(JSON.stringify(historicalV1));
  await expectNoErrors(errors);
});

test('the game runs when storage is blocked', async ({ page }) => {
  const errors = watchConsole(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });
  });
  await page.goto('./');
  await solve(page, 0, 0);
  await expect(page.locator('.bar .mid span')).toHaveText('2 of 5');
  await expectNoErrors(errors);
});

// Findings of the outside review of 28. 12. 2026: each test failed on the build it reviewed.
import { type Page, expect, test } from '@playwright/test';
import { expectNoErrors, levels, playLessons, saveWith, seedSave, solve, takeHint, watchConsole } from './helpers.ts';

const tile = (c: number) => `.tile[data-cell="${c}"]`;
const at = (n: number, row: number, col: number) => (row - 1) * n + col - 1;
const hintButton = '.tool[data-act=hint]:visible';
const hintsLeft = '[data-hints]:visible';

/** Everything the player may still need, the button above all, stays on the screen. */
async function insideScreen(page: Page, selector: string, w: number, h: number) {
  const box = (await page.locator(selector).filter({ visible: true }).first().boundingBox())!;
  expect(box.x, selector).toBeGreaterThanOrEqual(-0.5);
  expect(box.y, selector).toBeGreaterThanOrEqual(-0.5);
  expect(box.x + box.width, selector).toBeLessThanOrEqual(w + 0.5);
  expect(box.y + box.height, selector).toBeLessThanOrEqual(h + 0.5);
}

const wideFont = '.sheet, .sheet * { font-family: "DejaVu Sans", Verdana, sans-serif !important; }';

for (const [w, h] of [[1366, 650], [1366, 600], [1024, 600], [1280, 720], [800, 450], [667, 375], [390, 844], [360, 640], [320, 568]])
  test(`the main button of every sheet is on screen at ${w}x${h}, in a wide font, too`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'sizes are set here');
    test.setTimeout(60_000);
    await page.setViewportSize({ width: w, height: h });
    await seedSave(page, saveWith([0, 1, 2, 3, 4, 5, 6, 7]));
    await page.goto('./');
    await page.addStyleTag({ content: wideFont });
    // Rules with every element, a finished level, a finished chamber.
    await page.locator('[data-act=chambers]').click();
    await page.locator('.chamber[data-chamber="8"]').click();
    await insideScreen(page, '.sheet [data-act=close]', w, h);
    await page.locator('[data-level="0"]').click();
    if (await page.locator('.tool[data-act=rules]').filter({ visible: true }).count()) {
      await page.locator('.tool[data-act=rules]').filter({ visible: true }).click();
      await insideScreen(page, '.sheet .btn-primary', w, h);
      await page.locator('.sheet .btn-primary').click();
    }
    await solve(page, 8, 0);
    await expect(page.locator('.sheet.solved')).toBeVisible();
    await page.waitForTimeout(150);
    for (const s of ['.sheet.solved', '.sheet.solved [data-act=next]']) await insideScreen(page, s, w, h);
  });

for (const [w, h] of [[1366, 650], [1366, 600], [1024, 600], [800, 450], [390, 844], [360, 640], [320, 568]])
  test(`after the last lesson the way on is on screen at ${w}x${h}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'sizes are set here');
    await page.setViewportSize({ width: w, height: h });
    await page.goto('./');
    await page.addStyleTag({ content: wideFont });
    await playLessons(page);
    await page.waitForTimeout(1500);
    for (const s of ['.learned h2', '.learned .btn-primary']) await insideScreen(page, s, w, h);
  });

test('a finished room fits the smallest windows with its relic', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'sizes are set here');
  for (const [w, h] of [[1366, 600], [800, 450], [360, 640], [320, 568]]) {
    await page.setViewportSize({ width: w, height: h });
    const save = saveWith([0]);
    delete (save.progress.solved as Record<string, number>)['antechamber/9'];
    await page.goto('./');
    await page.evaluate((s) => localStorage.setItem('knot-grid:save', s), JSON.stringify(save));
    await page.goto('./');
    await page.addStyleTag({ content: wideFont });
    await page.locator('[data-act=continue]').click();
    await solve(page, 0, 9);
    await expect(page.locator('.relic-reveal')).toBeVisible();
    await page.waitForTimeout(150);
    await insideScreen(page, '.sheet.solved [data-act=next]', w, h);
  }
});

test('the same advice is paid for once, also after a refused tap or a reload', async ({ page }) => {
  const save = saveWith([0]);
  await page.goto('./');
  await page.evaluate((s) => localStorage.setItem('knot-grid:save', s), JSON.stringify(save));
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  await page.locator(tile(at(5, 3, 5))).click();
  await expect(page.locator(tile(at(5, 3, 5)))).toHaveClass(/seal/);
  await page.locator(hintButton).click();
  await expect(page.locator(hintsLeft)).toHaveText('2');
  const advice = await page.locator('.coach').textContent();
  await page.locator(tile(at(5, 4, 5))).click();
  await expect(page.locator('.coach')).toHaveText('The stones would touch here.');
  await page.locator(hintButton).click();
  await expect(page.locator('.coach')).toHaveText(advice!);
  await expect(page.locator(hintsLeft)).toHaveText('2');
  await page.reload();
  await page.locator('[data-act=continue]').click();
  await page.locator(hintButton).click();
  await expect(page.locator('.coach')).toHaveText(advice!);
  await expect(page.locator(hintsLeft)).toHaveText('2');
});

test('two open tabs do not take progress from each other even where they cannot talk', async ({ context }) => {
  // Without a channel both tabs play; with it only one does (second-review.spec.ts).
  await context.addInitScript(() => Object.defineProperty(window, 'BroadcastChannel', { value: undefined }));
  const a = await context.newPage();
  await a.goto('./');
  await a.evaluate((s) => localStorage.setItem('knot-grid:save', s), JSON.stringify(saveWith([0])));
  await a.goto('./');
  const b = await context.newPage();
  await b.goto('./');
  await a.bringToFront();
  await a.locator('[data-act=continue]').click();
  await solve(a, 1, 0);
  await expect(a.locator('.sheet.solved')).toBeVisible();
  await b.bringToFront();
  await b.locator('[data-act=settings]').click();
  await b.locator('[data-set=music]').click();
  await a.reload();
  await expect(a.locator('[data-act=continue]')).toContainText('2/10');
  const saved = JSON.parse((await a.evaluate(() => localStorage.getItem('knot-grid:save')))!);
  expect(saved.settings.music).toBe(false);
  expect(saved.progress.solved['echoes/0']).toBe(3);
});

test('a win never opens over the board that was started after it', async ({ page }) => {
  await seedSave(page, { ...saveWith([0]), settings: { sound: false, language: 'en', reducedMotion: false } });
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  await solve(page, 1, 0);
  await page.evaluate(() => {
    (document.querySelector('.screen.play [data-act=home]') as HTMLElement).click();
    (document.querySelector('[data-act=continue]') as HTMLElement).click();
  });
  await page.waitForTimeout(1600);
  await expect(page.locator('.sheet.solved')).toHaveCount(0);
  await expect(page.locator('.bar .mid span')).toHaveText('Level 2 of 10');
});

test('an open window keeps the keyboard to itself and gives it back', async ({ page, isMobile }) => {
  test.skip(isMobile, 'keyboard controls are a desktop feature');
  await seedSave(page, saveWith([0]));
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  await page.locator('[data-act=settings]').click();
  for (let k = 0; k < 12; k++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest('.layer'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect(page.locator('.tile.seal')).toHaveCount(0);
  await expect(page.locator('[data-act=settings]')).toBeFocused();
});

for (const reducedMotion of [false, true])
  test(`a stone follows the finger to its new tile (reduced motion ${reducedMotion ? 'on' : 'off'})`, async ({ page }) => {
    await seedSave(page, { ...saveWith([0]), settings: { sound: false, language: 'en', reducedMotion } });
    await page.goto('./');
    await page.locator('[data-act=continue]').click();
    const [from, to] = [at(5, 3, 5), at(5, 3, 4)];
    expect(levels[1].levels[0].zones[from]).toBe(levels[1].levels[0].zones[to]);
    await page.locator(tile(from)).click();
    const [a, b] = [(await page.locator(tile(from)).boundingBox())!, (await page.locator(tile(to)).boundingBox())!];
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(page.locator(tile(to))).toHaveClass(/seal/);
    await expect(page.locator(tile(from))).not.toHaveClass(/seal/);
  });

test('the wait for a free hint runs down in front of the player and ends in the hint', async ({ page }) => {
  const errors = watchConsole(page);
  const save = saveWith([0]);
  await page.clock.install();
  await seedSave(page, { ...save, progress: { ...save.progress, coins: 0, hints: 0 } });
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  await page.locator(hintButton).click();
  await page.clock.runFor(60_000);
  await expect(page.locator('.sheet')).toContainText(/0[01]:\d\d/);
  await expect(page.locator('.sheet')).not.toContainText('02:00');
  await page.clock.runFor(61_000);
  await page.locator('.sheet .btn-primary').click();
  await expect(page.locator('.board.teaching')).toBeVisible();
  await expectNoErrors(errors);
});

test('a treasure finished after midnight keeps its own date', async ({ page }) => {
  const save = saveWith([0]);
  await page.clock.install({ time: new Date('2027-01-05T23:58:00Z') });
  await seedSave(page, { ...save, progress: { ...save.progress, hints: 9 } });
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) } }));
  await page.goto('./');
  await page.locator('[data-act=daily]').click();
  await expect(page.locator('.bar .mid span')).toHaveText('January 5');
  await page.clock.fastForward(5 * 60_000);
  const stones = Math.sqrt(await page.locator('.tile').count());
  for (let k = 0; k < stones; k++) {
    await page.locator(hintButton).click();
    await takeHint(page);
  }
  await page.clock.runFor(1500);
  await expect(page.locator('.streak-line')).toContainText('A new treasure awaits');
  await page.locator('[data-act=copy]').click();
  await expect(page.locator('.copy-text')).toContainText('2027-01-05');
});

test('the third lesson never scolds the player for doing what it asked', async ({ page }) => {
  await page.goto('./');
  await solve(page, 0, 0);
  await expect(page.locator('.coach')).toContainText("can't touch");
  await solve(page, 0, 1);
  await expect(page.locator('.coach')).toContainText('Torches give light');
  await page.locator(tile(0)).click();
  await expect(page.locator('.tile.dark')).toHaveCount(2);
  await expect(page.locator('.coach')).not.toHaveAttribute('data-tone', 'bad');
  await expect(page.locator('.tile.doomed')).toHaveCount(0);
  await expect(page.locator('.coach')).toContainText('last tile');
});

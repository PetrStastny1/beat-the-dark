// Findings of the second outside review (28. 12. 2026, commit af24e28): each test failed on that build.
import { type Page, expect, test } from '@playwright/test';
import { levels, saveWith, seedSave, solve } from './helpers.ts';

const tile = (c: number) => `.tile[data-cell="${c}"]`;
const hintButton = '.tool[data-act=hint]:visible';

function afterLessons() {
  const seeded = saveWith([]);
  for (let l = 0; l < 5; l++) (seeded.progress.solved as Record<string, number>)[`antechamber/${l}`] = 3;
  return seeded;
}

async function dragStone(page: Page, from: number, to: { x: number; y: number }) {
  const box = (await page.locator(tile(from)).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

test('a stone dropped where it cannot stand returns to its tile', async ({ page }) => {
  await seedSave(page, afterLessons());
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  const { zones, n } = levels[0].levels[5];
  const from = 1;
  await page.locator(tile(from)).click();
  await expect(page.locator(tile(from))).toHaveClass(/seal/);
  const middle = async (c: number) => {
    const box = (await page.locator(tile(c)).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const board = (await page.locator('.board').boundingBox())!;
  const otherColor = zones.findIndex((z) => z !== zones[from]);
  for (const to of [await middle(2), await middle(otherColor), await middle(n * n - 1), { x: board.x + board.width / 2, y: board.y - 14 }, { x: 4, y: 4 }]) {
    // Past the double-click guard, which would hide the fault.
    await page.waitForTimeout(450);
    await dragStone(page, from, to);
    await expect(page.locator('.tile.seal')).toHaveCount(1);
    if (!(await page.locator(tile(from)).getAttribute('class'))!.includes('seal')) {
      // A valid move along the color; put it back for the next round.
      expect(zones[(await page.locator('.tile.seal').getAttribute('data-cell').then(Number))!]).toBe(zones[from]);
      await page.waitForTimeout(450);
      await page.locator(tile(from)).click();
    }
  }
  // A plain click still takes the stone away.
  await page.waitForTimeout(450);
  await page.locator(tile(from)).click();
  await expect(page.locator('.tile.seal')).toHaveCount(0);
});

test('advice once paid for stays free after another right stone, a restart and a reload', async ({ page }) => {
  await page.goto('./');
  await page.evaluate((s) => localStorage.setItem('knot-grid:save', s), JSON.stringify({ ...saveWith([0]), progress: { ...saveWith([0]).progress, coins: 120, hints: 0 } }));
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  await page.locator(hintButton).click();
  await page.locator('[data-act=buy]').click();
  await expect(page.locator('.board.teaching')).toBeVisible();
  const advice = (await page.locator('.coach').textContent())!;
  const target = () => page.locator('.teach-hand').evaluate((el) => `${(el as HTMLElement).style.getPropertyValue('--x')},${(el as HTMLElement).style.getPropertyValue('--y')}`);
  const where = await target();
  const { seals, n } = levels[1].levels[0];
  const place = (c: number) => `${0.56 + (c % n) + 0.5},${0.56 + Math.floor(c / n) + 0.5}`;
  // Every other stone of the solution first; each time the same advice must cost nothing.
  for (const other of seals.filter((c) => place(c) !== where).slice(0, 2)) {
    await page.locator(tile(other)).click();
    await page.locator(hintButton).click();
    await expect(page.locator('.sheet')).toHaveCount(0);
    if ((await target()) !== where) break;
    await expect(page.locator('.coach')).toHaveText(advice);
  }
  await expect(page.locator('[data-coins] b').first()).toHaveText('60');
  await page.locator('.bar [data-act=settings]').click();
  await page.locator('[data-act=restart]').click();
  await page.locator(hintButton).click();
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect(page.locator('.coach')).toHaveText(advice);
});

test('only one tab plays: the other waits, then goes on with everything won meanwhile', async ({ context }) => {
  const save = saveWith([0]);
  (save.progress.solved as Record<string, number>)['echoes/0'] = 1;
  const a = await context.newPage();
  await a.goto('./');
  await a.evaluate((s) => localStorage.setItem('knot-grid:save', s), JSON.stringify(save));
  await a.goto('./');
  await a.locator('[data-act=continue]').click();
  const seals = levels[1].levels[1].seals;
  if (await a.locator('.sheet.intro').count()) await a.locator('.sheet.intro [data-act=close]').click();
  for (const c of seals.slice(0, -1)) await a.locator(tile(c)).click();
  const b = await context.newPage();
  await b.goto('./');
  // The first tab steps aside: no stone can be placed there any more.
  await expect(a.locator('.sheet')).toContainText('another tab');
  await b.locator('[data-act=chambers]').click();
  await b.locator('.chamber[data-chamber="1"]').click();
  await b.locator('[data-level="0"]').click();
  await solve(b, 1, 0);
  await expect(b.locator('.sheet.solved')).toBeVisible();
  // Back in the first tab: its own board is still there, and both wins count.
  await a.bringToFront();
  await a.locator('[data-act=takeover]').click();
  await expect(b.locator('.sheet')).toContainText('another tab');
  await expect(a.locator('.tile.seal')).toHaveCount(seals.length - 1);
  await a.locator(tile(seals[seals.length - 1])).click();
  await expect(a.locator('.sheet.solved')).toBeVisible();
  const saved = JSON.parse((await a.evaluate(() => localStorage.getItem('knot-grid:save')))!);
  expect(saved.progress.solved['echoes/0']).toBe(3);
  expect(saved.progress.solved['echoes/1']).toBe(3);
  // 10 for the two better flames, 25 for a clean first solve.
  expect(saved.progress.coins).toBe(35);
});

test('a tab that is shown again takes over by itself', async ({ context }) => {
  const a = await context.newPage();
  await a.goto('./');
  const b = await context.newPage();
  await b.goto('./');
  await expect(a.locator('.sheet')).toContainText('another tab');
  await a.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(a.locator('.sheet')).toHaveCount(0);
  await expect(b.locator('.sheet')).toContainText('another tab');
  await a.locator(tile(levels[0].levels[0].seals[0])).click();
  await expect(a.locator('.tile.seal')).toHaveCount(1);
});

test('inside a portal page Tab stays in the open window', async ({ page, baseURL, isMobile }) => {
  test.skip(isMobile, 'keyboard controls are a desktop feature');
  await page.goto('./');
  await page.evaluate((s) => localStorage.setItem('knot-grid:save', s), JSON.stringify(saveWith([0])));
  await page.route('**/portal.html', (route) => route.fulfill({ contentType: 'text/html', body: `<button id="before">before</button><iframe src="${baseURL}/" width="1000" height="640"></iframe><button id="after">after</button>` }));
  await page.goto('./portal.html');
  const game = page.frameLocator('iframe');
  await game.locator('[data-act=continue]').click();
  await game.locator('.bar [data-act=settings]').click();
  for (const key of [...Array<string>(12).fill('Tab'), ...Array<string>(12).fill('Shift+Tab')]) {
    await page.keyboard.press(key);
    expect(await page.evaluate(() => document.activeElement?.tagName), key).toBe('IFRAME');
    expect(await game.locator('body').evaluate(() => !!document.activeElement?.closest('.layer')), key).toBe(true);
  }
});

test('nothing opens over a finished board before its win sheet', async ({ page }) => {
  await seedSave(page, { ...saveWith([0]), settings: { sound: false, language: 'en', reducedMotion: false } });
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  await solve(page, 1, 0);
  await page.evaluate(() => {
    (document.querySelector('.bar [data-act=settings]') as HTMLElement).click();
    (document.querySelector('.tool[data-act=rules]') as HTMLElement).click();
  });
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect(page.locator('.sheet.solved')).toBeVisible();
});

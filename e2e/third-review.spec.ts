// Findings of the third outside review (28. 12. 2026, commit 2f12cd4): each test failed on that build.
import { expect, test } from '@playwright/test';
import { levels, saveWith, seedSave } from './helpers.ts';

const tile = (c: number) => `.tile[data-cell="${c}"]`;
const hintButton = '.tool[data-act=hint]:visible';
const undoButton = '[data-act=undo]:visible';

test('a setting changed in another tab does not take Undo away', async ({ context }) => {
  const a = await context.newPage();
  await a.goto('./');
  await a.evaluate((s) => localStorage.setItem('knot-grid:save', s), JSON.stringify(saveWith([0])));
  await a.goto('./');
  await a.locator('[data-act=continue]').click();
  const [first, second] = levels[1].levels[0].seals;
  await a.locator(tile(first)).click();
  await a.locator(tile(second)).click();
  const b = await context.newPage();
  await b.goto('./');
  await b.locator('.home-top [data-act=settings]').click();
  await b.locator('.sheet [data-set=sound]').click();
  await a.bringToFront();
  await a.locator('[data-act=takeover]').click();
  await expect(a.locator('.tile.seal')).toHaveCount(2);
  await a.locator(undoButton).first().click();
  await expect(a.locator('.tile.seal')).toHaveCount(1);
  await a.locator(undoButton).first().click();
  await expect(a.locator('.tile.seal')).toHaveCount(0);
});

test('a mouse click right after a long touch counts', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a mouse next to the touch screen');
  await seedSave(page, saveWith([0]));
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  const [a, b] = levels[1].levels[0].seals;
  // A long touch whose click never comes, as on touch laptops.
  const touch = { pointerType: 'touch', bubbles: true, button: 0 };
  await page.locator(tile(b)).dispatchEvent('pointerdown', touch);
  await expect(page.locator(tile(b))).toHaveClass(/mark/);
  await page.locator(tile(b)).dispatchEvent('pointerup', touch);
  await page.locator(tile(a)).click();
  await expect(page.locator(tile(a))).toHaveClass(/seal/);
});

test('the words of a hint come back after a wrong drag', async ({ page }) => {
  await seedSave(page, { ...saveWith([0]), progress: { ...saveWith([0]).progress, hints: 1 } });
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  const { seals, zones } = levels[1].levels[0];
  await page.locator(tile(seals[0])).click();
  await page.locator(hintButton).click();
  const advice = (await page.locator('.coach').textContent())!;
  const to = zones.findIndex((z, c) => z >= 0 && z !== zones[seals[0]] && c !== seals[0]);
  const middle = async (c: number) => {
    const box = (await page.locator(tile(c)).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  await page.mouse.move(...(await middle(seals[0])));
  await page.mouse.down();
  await page.mouse.move(...(await middle(to)), { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.coach')).not.toHaveText(advice);
  await page.locator(hintButton).click();
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect(page.locator('.coach')).toHaveText(advice);
});

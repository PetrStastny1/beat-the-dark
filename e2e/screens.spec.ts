import { type Page, expect, test } from '@playwright/test';
import { expectNoErrors, levels, playLessons, saveWith, seedSave, solve, watchConsole } from './helpers.ts';

/** Asks for a hint and puts the stone where the hand points. */
async function followHint(page: Page) {
  await page.locator('.tool[data-act=hint]:visible').click();
  await takeHint(page);
}

async function takeHint(page: Page) {
  await expect(page.locator('.board.teaching')).toBeVisible();
  await expect(page.locator('.coach')).not.toHaveText('');
  // The hand sits on the centre of its tile (one frame later: positions change with a 1 ms transition).
  await page.waitForTimeout(80);
  const at = (await page.locator('.teach-hand').boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
}

test('home shows the daily treasure; it plays, pays and starts a streak', async ({ page }) => {
  const errors = watchConsole(page);
  const seeded = saveWith([0]);
  await seedSave(page, { ...seeded, progress: { ...seeded.progress, hints: 9 } });
  await page.goto('./');
  await expect(page.locator('.daily-card')).toContainText(/Treasure of the day/);
  await page.locator('[data-act=daily]').click();
  await expect(page.locator('.screen.play.is-daily')).toBeVisible();
  // As many hints as the board has seals (the treasure's size depends on the date).
  const seals = Math.sqrt(await page.locator('.tile').count());
  for (let k = 0; k < seals; k++) await followHint(page);
  await expect(page.locator('.sheet.solved')).toBeVisible();
  await expect(page.locator('.streak-line')).toContainText('1');
  await expect(page.locator('[data-act=copy]')).toBeVisible();
  await page.locator('.solved-actions [data-act=home]').click();
  await expect(page.locator('.daily-card')).toContainText(/streak 1/);
  await expectNoErrors(errors);
});

test('a new player cannot open the daily treasure before the first chamber', async ({ page }) => {
  const errors = watchConsole(page);
  await seedSave(page, saveWith([]));
  await page.goto('./');
  const card = page.locator('.daily-card');
  await expect(card).toHaveClass(/locked/);
  await expect(card).toBeDisabled();
  await expect(card).toContainText(/Opens after the First Room/);
  await page.locator('[data-act=continue]').click();
  await expect(page.locator('.screen.play')).toBeVisible();
  await expectNoErrors(errors);
});

test('after the first chamber the treasure is a 6x6 with only numbers, no unseen elements', async ({ page }) => {
  await seedSave(page, saveWith([0]));
  await page.goto('./');
  await page.locator('[data-act=daily]').click();
  await expect(page.locator('.screen.play.is-daily')).toBeVisible();
  await expect(page.locator('.tile')).toHaveCount(36);
  await expect(page.locator('.tile.fixture')).toHaveCount(0);
  await expect(page.locator('.tile.altar')).toHaveCount(0);
  await expect(page.locator('.intro')).toHaveCount(0);
});

test('chambers, levels, relics and settings open and close', async ({ page }) => {
  const errors = watchConsole(page);
  await seedSave(page, saveWith([0, 1]));
  await page.goto('./');
  await page.locator('[data-act=chambers]').click();
  await expect(page.locator('.chamber')).toHaveCount(13);
  await expect(page.locator('.chamber[data-chamber="3"]')).toBeDisabled();
  await page.locator('.chamber[data-chamber="2"]').click();
  await expect(page.locator('.level')).toHaveCount(10);
  await page.locator('[data-act=close]').click();
  await page.locator('.bar [data-act=home]').click();
  await page.locator('[data-act=relics]').click();
  await expect(page.locator('.relic-card')).toHaveCount(17);
  await page.locator('.bar [data-act=home]').click();
  await page.locator('[data-act=settings]').click();
  await page.locator('[data-lang=cs]').click();
  await expect(page.locator('[data-act=continue]')).toContainText('Pokračovat');
  await expectNoErrors(errors);
});

test('a new element is introduced before its first level', async ({ page }) => {
  await seedSave(page, saveWith([0]));
  await page.goto('./');
  await page.locator('[data-act=chambers]').click();
  await page.locator('.chamber[data-chamber="1"]').click();
  // Level 12 (index 1 of chamber 2) is the first mirror level; unlock it by solving level 11.
  await page.locator('[data-level="0"]').click();
  await solve(page, 1, 0);
  await page.locator('[data-act=next]').click();
  await expect(page.locator('.sheet.intro')).toBeVisible();
  await page.locator('.sheet.intro [data-act=close]').click();
  await expect(page.locator('.tile.mirror')).toHaveCount(1);
});

test('completing a chamber reveals its relic and continues to the next chamber', async ({ page }) => {
  const save = saveWith([0]);
  delete (save.progress.solved as Record<string, number>)['antechamber/9'];
  await seedSave(page, save);
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  await solve(page, 0, 9);
  await expect(page.locator('.relic-reveal')).toBeVisible();
  await expect(page.locator('.sheet.solved')).toContainText('Fire Jar');
  await page.locator('[data-act=next]').click();
  await expect(page.locator('.bar .mid strong')).toContainText('Hall of Mirrors');
});

test('a hint says why and points; asking again is free; without hints the shop offers coins and a way out', async ({ page }) => {
  const save = saveWith([0]);
  await seedSave(page, { ...save, progress: { ...save.progress, coins: 100, hints: 1 } });
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  const hint = page.locator('.tool[data-act=hint]:visible');
  await hint.click();
  await expect(page.locator('.tile.seal')).toHaveCount(0);
  await expect(page.locator('[data-hints]:visible')).toHaveText('0');
  await hint.click();
  await expect(page.locator('.sheet')).toHaveCount(0);
  await takeHint(page);
  await expect(page.locator('.tile.seal')).toHaveCount(1);
  await hint.click();
  await expect(page.locator('.sheet')).toContainText('Out of hints');
  await page.locator('[data-act=buy]').click();
  await takeHint(page);
  await expect(page.locator('.tile.seal')).toHaveCount(2);
});

test('hints are free in the first chamber, and point out a wrong stone first', async ({ page }) => {
  const save = saveWith([]);
  for (let l = 0; l < 5; l++) (save.progress.solved as Record<string, number>)[`antechamber/${l}`] = 3;
  await seedSave(page, save);
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  const { zones, seals } = levels[0].levels[5];
  const wrong = zones.findIndex((_, c) => !seals.includes(c));
  await page.locator(`.tile[data-cell="${wrong}"]`).click();
  await followHint(page);
  await expect(page.locator(`.tile[data-cell="${wrong}"]`)).not.toHaveClass(/seal/);
  for (let k = 0; k < seals.length; k++) await followHint(page);
  await expect(page.locator('.sheet.solved')).toBeVisible();
  await expect(page.locator('[data-hints]').first()).toHaveText('3');
});

test('a rewarded hint lands on the board it was asked on, or stays banked after leaving it', async ({ page }) => {
  const errors = watchConsole(page);
  const save = saveWith([0]);
  await seedSave(page, { ...save, progress: { ...save.progress, coins: 0, hints: 0 } });
  await page.goto('./?ads=1');
  await page.locator('[data-act=continue]').click();
  const hint = page.locator('.tool[data-act=hint]:visible');
  // Same board: the reward is used right away.
  await hint.click();
  await page.locator('[data-act=ad]').click();
  await expect(page.locator('.fake-ad')).toHaveCount(0);
  await takeHint(page);
  await expect(page.locator('.tile.seal')).toHaveCount(1);
  // Leaving while the ad runs: the new board stays untouched and the hint is banked.
  await hint.click();
  await page.locator('[data-act=ad]').click();
  await expect(page.locator('.fake-ad')).toBeVisible();
  await page.evaluate(() => {
    const click = (selector: string) => (document.querySelector(selector) as HTMLElement).click();
    click('.screen.play [data-act=home]');
    click('[data-act=chambers]');
    click('.chamber[data-chamber="0"]');
    click('.level[data-level="5"]');
  });
  await expect(page.locator('.fake-ad')).toHaveCount(0);
  await expect(page.locator('.screen.play')).toBeVisible();
  await expect(page.locator('.tile.seal')).toHaveCount(0);
  await expect(page.locator('[data-hints]:visible').first()).toHaveText('1');
  await expectNoErrors(errors);
});

test('desktop: the rules panel fits the screen in the fullest chamber', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the side panel is desktop only');
  const last = levels.length - 2;
  await seedSave(page, saveWith(levels.map((_, i) => i).filter((i) => i < last)));
  for (const [w, h] of [[1280, 720], [1366, 650], [1024, 768]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const chamber of [last, 8]) {
      await page.goto('./');
      await page.locator('[data-act=chambers]').click();
      await page.locator(`.chamber[data-chamber="${chamber}"]`).click();
      await page.locator('[data-level="0"]').click();
      // Players see this in their own system font, so it has to fit in a wide one, too.
      await page.addStyleTag({ content: '.side-left * { font-family: "DejaVu Sans", Verdana, sans-serif !important; }' });
      const panel = page.locator('.side-left .panel');
      expect(await panel.evaluate((el) => el.scrollHeight - el.clientHeight), `${w}x${h} chamber ${chamber} scrolls`).toBeLessThanOrEqual(1);
      const box = (await page.locator('.side-left .panel').boundingBox())!;
      expect(box.y, `${w}x${h} chamber ${chamber}`).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `${w}x${h} chamber ${chamber}`).toBeLessThanOrEqual(h);
    }
  }
});

test('the Cross tool says it is on and draws a cross; a hint turns it off', async ({ page }) => {
  await seedSave(page, saveWith([0]));
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  await page.locator('.tool[data-tool=mark]:visible').click();
  await expect(page.locator('.coach')).toContainText('Cross is on');
  const free = levels[1].levels[0].zones.findIndex((_, c) => !levels[1].levels[0].seals.includes(c));
  await page.locator(`.tile[data-cell="${free}"]`).click();
  await expect(page.locator(`.tile[data-cell="${free}"] .cross`)).toHaveCSS('opacity', '1');
  await expect(page.locator('.tile.seal')).toHaveCount(0);
  await followHint(page);
  await expect(page.locator('.tile.seal')).toHaveCount(1);
  await expect(page.locator('.tool[data-tool=mark]:visible')).toHaveAttribute('aria-pressed', 'false');
});

test('a player without hints and coins gets a free hint after two minutes', async ({ page }) => {
  const save = saveWith([0]);
  await page.clock.install();
  await seedSave(page, { ...save, progress: { ...save.progress, coins: 10, hints: 0 } });
  await page.goto('./');
  await page.locator('[data-act=continue]').click();
  const hint = page.locator('.tool[data-act=hint]:visible');
  await hint.click();
  await expect(page.locator('.sheet')).toContainText('A hint costs 60 coins. You have 10.');
  await page.locator('.sheet [data-act=close]').click();
  await page.clock.fastForward(121_000);
  await hint.click();
  await expect(page.locator('.board.teaching')).toBeVisible();
  await hint.click();
  await expect(page.locator('.sheet')).toHaveCount(0);
});

test('an altar shows how many of its two beams reach it', async ({ page }) => {
  await seedSave(page, saveWith([0, 1, 2, 3, 4, 5, 6, 7]));
  await page.goto('./');
  await page.locator('[data-act=chambers]').click();
  await page.locator('.chamber[data-chamber="8"]').click();
  await page.locator('[data-level="0"]').click();
  const altar = page.locator(`.tile[data-cell="${levels[8].levels[0].altars[0]}"]`);
  await expect(altar.locator('.altar-mark')).toBeVisible();
  await solve(page, 8, 0);
  await expect(altar).toHaveAttribute('data-beams', '2');
});

for (const [w, h] of [[800, 450], [1280, 720], [390, 844], [360, 640]])
  test(`nothing runs off the screen at ${w}x${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    const inside = async (selector: string) => {
      const box = (await page.locator(selector).filter({ visible: true }).first().boundingBox())!;
      expect(box.x, selector).toBeGreaterThanOrEqual(-1);
      expect(box.y, selector).toBeGreaterThanOrEqual(-1);
      expect(box.x + box.width, selector).toBeLessThanOrEqual(w + 1);
      expect(box.y + box.height, selector).toBeLessThanOrEqual(h + 1);
    };
    await page.goto('./');
    for (const s of ['.coach', '.board']) await inside(s);
    await playLessons(page);
    await page.waitForTimeout(1500);
    for (const s of ['.learned h2', '.learned .btn-primary']) await inside(s);
    await page.locator('.learned [data-act=next]').click();
    for (const s of ['.coach', '.board', '.tool[data-act=undo]', '.tool[data-act=hint]']) await inside(s);
    await page.locator('.tool[data-act=rules]:visible').click();
    await page.waitForTimeout(400);
    await inside('.sheet .btn-primary');
    await page.locator('.sheet .btn-primary').click();
    await solve(page, 0, 5);
    await page.waitForTimeout(3200);
    for (const s of ['.sheet.solved h2', '.sheet.solved [data-act=next]']) await inside(s);
  });

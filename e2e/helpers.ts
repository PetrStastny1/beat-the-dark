import { type Page, expect } from '@playwright/test';
import data from '../src/content/levels.json' with { type: 'json' };

export const levels = data.chambers;

/** Fails the test on any console error or uncaught exception. */
export function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

export async function solve(page: Page, chamber: number, level: number) {
  for (const c of levels[chamber].levels[level].seals) await page.locator(`.tile[data-cell="${c}"]`).click();
}

/** Plays the five lessons as they ask, the mistake on purpose in the third one included. */
export async function playLessons(page: Page) {
  for (let l = 0; l < 5; l++) {
    await expect(page.locator('.bar .mid span')).toHaveText(`${l + 1} of 5`);
    if (l === 2) {
      await page.locator('.tile[data-cell="0"]').click();
      await expect(page.locator('.coach')).toContainText('last tile');
    }
    await solve(page, 0, l);
  }
  await expect(page.locator('.sheet.learned')).toBeVisible();
}

/** Clicks the tile under the hand once the hand has stopped moving (it glides in real time). */
export async function takeHint(page: Page) {
  await expect(page.locator('.board.teaching')).toBeVisible();
  await expect(page.locator('.coach')).not.toHaveText('');
  const hand = async () => (await page.locator('.teach-hand').boundingBox())!;
  let at = await hand();
  for (let still = 0; still < 3; ) {
    await page.waitForTimeout(50);
    const next = await hand();
    still = Math.hypot(next.x - at.x, next.y - at.y) < 0.5 ? still + 1 : 0;
    at = next;
  }
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
}

export async function seedSave(page: Page, save: object) {
  await page.addInitScript((s) => localStorage.setItem('knot-grid:save', s), JSON.stringify(save));
}

export function saveWith(solvedChambers: number[], extra: Record<string, unknown> = {}) {
  const solved: Record<string, number> = {};
  for (const ci of solvedChambers) levels[ci].levels.forEach((_, l) => (solved[`${levels[ci].id}/${l}`] = 3));
  return {
    v: 2,
    onboarded: true,
    boards: {},
    settings: { sound: false, language: 'en', reducedMotion: true },
    progress: { coins: 0, hints: 3, solved, relics: [], daily: { last: null, streak: 0, best: 0, total: 0 } },
    ...extra,
  };
}

export async function expectNoErrors(errors: string[]) {
  expect(errors, errors.join('\n')).toEqual([]);
}

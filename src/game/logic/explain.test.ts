import assert from 'node:assert/strict';
import { test } from 'node:test';
import { campaign, dailyPools } from '../../content/levels.ts';
import { LESSONS } from './campaign.ts';
import { closedTiles, explainNext, explainWrong, touchingStone, visibleWrong, wrongStones } from './explain.ts';
import { LESSON_SCRIPTS } from './lessons.ts';
import { type Puzzle, evaluate } from './torchlight.ts';

const every: [string, Puzzle][] = [
  ...campaign.flatMap((c) => c.levels.map((p, i): [string, Puzzle] => [`${c.id} ${i + 1}`, p])),
  ...Object.entries(dailyPools).flatMap(([id, pool]) => pool.map((p, i): [string, Puzzle] => [`daily ${id} ${i + 1}`, p])),
];

test('hints lead every board from empty to solved, each onto a stone of the solution', () => {
  for (const [where, p] of every) {
    const stones = new Set<number>();
    for (let step = explainNext(p, stones); step; step = explainNext(p, stones)) {
      assert.ok(p.seals.includes(step.cell) && !stones.has(step.cell), `${where}: ${JSON.stringify(step)}`);
      if (step.reason === 'number') assert.notEqual(p.torches[step.torch!].reach, undefined, where);
      stones.add(step.cell);
    }
    assert.ok(evaluate(p, stones).solved, where);
  }
});

test('what a hint says is true on the board', () => {
  for (const [where, p] of every) {
    if (p.rules === 'zones') continue;
    const stones = new Set<number>();
    for (let step = explainNext(p, stones); step; step = explainNext(p, stones)) {
      const { cell, reason } = step;
      const color = p.zones.flatMap((z, c) => (z === p.zones[cell] && c !== cell && !p.altars.includes(c) ? [c] : []));
      // "No light can reach this tile": nothing lights it even with no further stone.
      if (reason === 'dark') assert.ok(evaluate(p, stones).dark[cell], where);
      if (reason === 'only') assert.ok(color.every((c) => touchingStone(p, stones, c) !== null), where);
      if (reason === 'shadow')
        for (const c of color) {
          const ev = evaluate(p, new Set([...stones, c]));
          assert.ok(touchingStone(p, stones, c) !== null || ev.doomed.size > 0 || (step.numbers && ev.torchState.includes('under')), `${where}: ${c}`);
        }
      stones.add(cell);
    }
  }
});

test('a wrong stone always gets a reason; right stones never look wrong', () => {
  for (const [where, p] of every) {
    if (p.rules === 'zones') continue;
    assert.equal(visibleWrong(p, new Set(p.seals)), null, where);
    const half = new Set(p.seals.slice(0, 2));
    assert.equal(visibleWrong(p, half), null, where);
    p.zones.forEach((z, c) => {
      if (z < 0 || p.seals.includes(c) || p.altars.includes(c)) return;
      const w = explainWrong(p, new Set([c]), c);
      if (w.reason === 'dark' || w.reason === 'full') assert.ok(w.tiles.length > 0, where);
      assert.deepEqual(wrongStones(p, new Set([c])), [c]);
    });
  }
});

test('crossed-out tiles never hide a stone of the solution', () => {
  for (const [where, p] of every) {
    const closed = closedTiles(p, new Set(p.seals.slice(0, 2)));
    for (const c of p.seals) assert.ok(!closed.has(c), where);
  }
});

test('the lesson scripts fit their boards', () => {
  assert.equal(LESSON_SCRIPTS.length, LESSONS);
  LESSON_SCRIPTS.forEach((script, i) => {
    const p = campaign[0].levels[i];
    assert.ok(p.seals.includes(script.first), `lesson ${i + 1}`);
    if (!script.trap) return;
    // The mistake on purpose darkens the tiles behind it, on the same colour, so the stone can move.
    const w = explainWrong(p, new Set([script.trap.cell]), script.trap.cell);
    assert.equal(w.reason, 'dark');
    assert.equal(p.zones[script.trap.cell], p.zones[script.first]);
    assert.ok(w.tiles.includes(script.first));
  });
  // Lesson 2 asks for "the colour with one free tile left" at every step after the first stone.
  const touch = campaign[0].levels[1];
  const stones = new Set([LESSON_SCRIPTS[1].first]);
  for (let step = explainNext(touch, stones); step; step = explainNext(touch, stones)) {
    assert.equal(step.reason, 'only');
    stones.add(step.cell);
  }
  // Lesson 4 starts on the only dark tile, lesson 5 on a board that is lit everywhere.
  const dark = (i: number) => evaluate(campaign[0].levels[i], new Set()).dark.flatMap((d, c) => (d ? [c] : []));
  assert.deepEqual(dark(3), [LESSON_SCRIPTS[3].first]);
  assert.deepEqual(dark(4), []);
});

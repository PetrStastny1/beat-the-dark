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

/** Counted here on its own, not with the code under test: can every other colour still get a stone without touching? */
function othersFit(p: Puzzle, stones: number[]): boolean {
  const z = p.zones.findIndex((id) => id >= 0 && !stones.some((s) => p.zones[s] === id));
  if (z < 0) return true;
  return p.zones.some((id, c) => id === p.zones[z] && !p.altars.includes(c) && touchingStone(p, new Set(stones), c) === null && othersFit(p, [...stones, c]));
}

test('what a hint says is true on the board, on every way through it', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (const [where, p] of every) {
    if (p.rules === 'zones') continue;
    // The way of the hints first, then the stones of the solution in other orders.
    for (let run = 0; run < 4; run++) {
      const stones = new Set<number>();
      for (let step = explainNext(p, stones); step; step = explainNext(p, stones)) {
        const { cell, reason } = step;
        const open = p.zones.flatMap((z, c) => (z === p.zones[cell] && c !== cell && !p.altars.includes(c) && touchingStone(p, stones, c) === null ? [c] : []));
        const at = `${where} with ${[...stones]}: ${cell} ${reason}`;
        // "No light can reach this tile": nothing lights it even with no further stone.
        if (reason === 'dark') assert.ok(evaluate(p, stones).dark[cell], at);
        if (reason === 'only') assert.equal(open.length, 0, at);
        for (const c of open) {
          const ev = evaluate(p, new Set([...stones, c]));
          const dark = ev.doomed.size > 0;
          const number = ev.torchState.includes('under');
          const noRoom = () => !othersFit(p, [...stones, c]);
          if (reason === 'shadow') assert.ok(dark || (step.numbers && number), `${at}, not ${c}`);
          if (reason === 'room') assert.ok(noRoom(), `${at}, not ${c}`);
          if (reason === 'mixed') assert.ok(dark || noRoom(), `${at}, not ${c}`);
        }
        const left = p.seals.filter((c) => !stones.has(c));
        stones.add(run === 0 ? cell : left[Math.floor(rnd() * left.length)]);
      }
      assert.ok(evaluate(p, stones).solved, where);
    }
  }
});

test('the tiles a wrong stone is blamed for really look dark, whatever else is on the board', () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (const [where, p] of every) {
    if (p.rules) continue;
    for (let run = 0; run < 6; run++) {
      const stones = new Set<number>();
      for (const z of new Set(p.zones.filter((id) => id >= 0))) {
        const free = p.zones.flatMap((id, c) => (id === z && !p.altars.includes(c) && touchingStone(p, stones, c) === null ? [c] : []));
        if (free.length && rnd() < 0.7) stones.add(free[Math.floor(rnd() * free.length)]);
      }
      const ev = evaluate(p, stones);
      for (const c of wrongStones(p, stones)) {
        const w = explainWrong(p, stones, c);
        if (w.reason === 'dark') for (const d of w.tiles) assert.ok(ev.dark[d], `${where} with ${[...stones]}: ${c} blamed for ${d}`);
        if (w.reason === 'number') assert.equal(ev.torchState[w.torch!], 'under', where);
      }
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

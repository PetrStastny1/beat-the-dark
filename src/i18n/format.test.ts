import assert from 'node:assert/strict';
import { test } from 'node:test';
import cs from './cs.json' with { type: 'json' };
import en from './en.json' with { type: 'json' };
import { format } from './format.ts';

test('Czech plural forms: 1 den, 2 dny, 5 dní', () => {
  assert.equal(format('cs', cs.streakDays, { n: 1 }), 'Série 1 den');
  assert.equal(format('cs', cs.streakDays, { n: 3 }), 'Série 3 dny');
  assert.equal(format('cs', cs.streakDays, { n: 5 }), 'Série 5 dní');
  assert.equal(format('cs', cs.whyNumber, { n: 1 }), 'Číslo 1: pochodeň osvítí 1 políčko a hned za ním stojí kámen.');
  assert.equal(format('cs', cs.whyNumber, { n: 2 }), 'Číslo 2: pochodeň osvítí 2 políčka a hned za nimi stojí kámen.');
});

test('English plural forms and plain values', () => {
  assert.equal(format('en', '{slips} {slips:slip|slips}', { slips: 1 }), '1 slip');
  assert.equal(format('en', '{slips} {slips:slip|slips}', { slips: 4 }), '4 slips');
});

test('both languages have the same texts with the same values', () => {
  const slots = (text: string) => [...text.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort().filter((x, i, all) => all.indexOf(x) === i);
  assert.deepEqual(Object.keys(cs).sort(), Object.keys(en).sort());
  for (const [key, text] of Object.entries(en)) {
    const other = (cs as Record<string, unknown>)[key];
    if (typeof text === 'string') assert.deepEqual(slots(String(other)), slots(text), key);
    else assert.deepEqual(Object.keys(other as object).sort(), Object.keys(text).sort(), key);
  }
});

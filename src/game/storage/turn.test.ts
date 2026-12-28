import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Channel, openTurn } from './turn.ts';

/** A channel shared by the tabs of one test; like the real one it never tells the sender. */
function wire() {
  const ends: Channel[] = [];
  return () => {
    const end: Channel = { onmessage: null, postMessage: (data) => ends.forEach((o) => o !== end && o.onmessage?.({ data })) };
    ends.push(end);
    return end;
  };
}

test('the tab that takes the turn last has it alone', () => {
  const open = wire();
  let time = 1;
  const lost = [0, 0, 0];
  const tabs = lost.map((_, i) => {
    const turn = openTurn(open, () => time, i + 1);
    turn.onLost(() => lost[i]++);
    return turn;
  });
  tabs[0].take();
  assert.deepEqual(lost, [0, 1, 1]);
  time = 2;
  tabs[1].take();
  assert.deepEqual(lost, [1, 1, 2]);
  time = 3;
  tabs[0].take();
  assert.deepEqual(lost, [1, 2, 3]);
});

test('two claims of the same moment leave exactly one tab playing', () => {
  const queue: (() => void)[] = [];
  const ends: Channel[] = [];
  // Both claims are on their way before either arrives.
  const open = () => {
    const end: Channel = { onmessage: null, postMessage: (data) => ends.forEach((o) => o !== end && queue.push(() => o.onmessage?.({ data }))) };
    ends.push(end);
    return end;
  };
  const lost: number[] = [];
  for (const id of [7, 4]) {
    const turn = openTurn(open, () => 5, id);
    turn.onLost(() => lost.push(id));
    queue.push(() => turn.take());
  }
  while (queue.length) queue.shift()!();
  assert.deepEqual(lost, [4]);
});

test('without a channel, or with foreign messages on it, the game just runs', () => {
  const alone = openTurn(() => { throw new Error('SecurityError'); }, () => 1, 1);
  alone.onLost(() => assert.fail());
  alone.take();
  const end: Channel = { onmessage: null, postMessage: () => undefined };
  const turn = openTurn(() => end, () => 1, 1);
  turn.onLost(() => assert.fail());
  turn.take();
  for (const data of [null, 'hi', { at: 'x' }, { at: 0, id: 9 }]) end.onmessage?.({ data });
});

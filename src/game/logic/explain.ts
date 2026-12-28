// Why a stone belongs on a tile, or why it cannot stay there, in reasons a player can see
// on the board. The coach line and the hints speak from here; pure and deterministic.
import { type Puzzle, canShowReach, chainTiles, evaluate, rightCells, usesLight, usesTouch } from './torchlight.ts';

/**
 * number: the tile right after a numbered torch's lit run.
 * dark:   no light can ever reach this tile, so only a stone can go there.
 * only:   the last free tile of its colour.
 * shadow: anywhere else in its colour a stone would leave a tile dark.
 * room:   anywhere else in its colour another colour would run out of tiles, or a rule breaks later.
 */
export type PlaceReason = 'number' | 'dark' | 'only' | 'shadow' | 'room';

export interface Place {
  cell: number;
  reason: PlaceReason;
  /** The torch the reason speaks about (reason 'number'). */
  torch?: number;
  /** Reason 'shadow': some of the other tiles fail a torch number, not the light. */
  numbers?: boolean;
}

/**
 * dark:  `tiles` stay dark for good. number: the torch's number can no longer be met.
 * full:  the colour of `tiles` has no free tile left. later: it only goes wrong further on.
 */
export type WrongReason = 'dark' | 'number' | 'full' | 'later';

export interface Wrong {
  reason: WrongReason;
  tiles: number[];
  torch?: number;
}

const near = (n: number, a: number, b: number) => a !== b && Math.abs((a % n) - (b % n)) <= 1 && Math.abs(Math.floor(a / n) - Math.floor(b / n)) <= 1;

/** The stone that keeps this tile closed because the two would touch, or null. */
export function touchingStone(p: Puzzle, stones: ReadonlySet<number>, cell: number): number | null {
  if (!usesTouch(p)) return null;
  for (const s of stones) if (near(p.n, s, cell)) return s;
  return null;
}

/** Tiles where a stone can never go while these stones stand: next to a stone of another colour. */
export function closedTiles(p: Puzzle, stones: ReadonlySet<number>): Set<number> {
  const out = new Set<number>();
  const taken = new Set([...stones].map((s) => p.zones[s]));
  p.zones.forEach((z, c) => {
    if (z >= 0 && !stones.has(c) && !taken.has(z) && !p.altars.includes(c) && touchingStone(p, stones, c) !== null) out.add(c);
  });
  return out;
}

/** Free tiles per colour that has no stone yet. */
function openTiles(p: Puzzle, stones: ReadonlySet<number>): Map<number, number[]> {
  const taken = new Set([...stones].map((s) => p.zones[s]));
  const out = new Map<number, number[]>();
  p.zones.forEach((z, c) => {
    if (z < 0 || taken.has(z)) return;
    const list = out.get(z) ?? [];
    if (!p.altars.includes(c) && touchingStone(p, stones, c) === null) list.push(c);
    out.set(z, list);
  });
  return out;
}

/** What a player can see going wrong with these stones, or null while all is fine. */
export function visibleWrong(p: Puzzle, stones: ReadonlySet<number>): Wrong | null {
  if (usesLight(p)) {
    const ev = evaluate(p, stones);
    if (ev.doomed.size) return { reason: 'dark', tiles: [...ev.doomed].sort((a, b) => a - b) };
    const torch = ev.torchState.indexOf('under');
    if (torch >= 0) return { reason: 'number', tiles: [], torch };
  }
  for (const [z, open] of openTiles(p, stones)) if (!open.length) return { reason: 'full', tiles: p.zones.flatMap((id, c) => (id === z ? [c] : [])) };
  return null;
}

/** Stones on the board that are not part of the solution. */
export function wrongStones(p: Puzzle, stones: ReadonlySet<number>): number[] {
  const right = new Set(rightCells(p));
  return [...stones].filter((c) => !right.has(c));
}

/** Why the stone on `cell` has to go: the first thing it visibly spoils. */
export function explainWrong(p: Puzzle, stones: ReadonlySet<number>, cell: number): Wrong {
  const right = new Set(rightCells(p));
  // Only this stone is on trial, so other wrong stones do not take the blame or give it.
  const others = new Set([...stones].filter((c) => c !== cell && right.has(c)));
  return visibleWrong(p, new Set([...others, cell])) ?? visibleWrong(p, new Set([cell])) ?? { reason: 'later', tiles: [] };
}

/** The easiest next stone for a board whose stones are all right, with the reason to say. */
export function explainNext(p: Puzzle, stones: ReadonlySet<number>): Place | null {
  const open = openTiles(p, stones);
  if (!open.size) return null;
  if (p.rules === 'zones') {
    const first = [...open.values()][0][0];
    return { cell: p.seals.find((c) => open.has(p.zones[c])) ?? first, reason: 'only' };
  }
  const light = usesLight(p);
  const free = new Set([...open.values()].flat());
  if (light) {
    const ev = evaluate(p, stones);
    // The last free tile of a colour is the plainest reason of all; then darkness, then numbers.
    for (const cells of open.values()) if (cells.length === 1) return { cell: cells[0], reason: ev.dark[cells[0]] ? 'dark' : 'only' };
    for (const c of free) if (ev.dark[c]) return { cell: c, reason: 'dark' };
    for (let i = 0; i < p.torches.length; i++) {
      const torch = p.torches[i];
      if (torch.reach === undefined || !canShowReach(p.n, torch, p.fixtures)) continue;
      const cell = chainTiles(p.n, torch, p.fixtures)[torch.reach];
      if (cell !== undefined && !stones.has(cell)) return { cell, reason: 'number', torch: i };
    }
  }
  for (const cells of open.values()) if (cells.length === 1) return { cell: cells[0], reason: 'only' };
  // Cross out every tile whose stone would spoil something at once, then look again.
  let reason: PlaceReason = light ? 'shadow' : 'room';
  const byNumber = new Set<number>();
  const left = new Map([...open].map(([z, cells]) => [z, [...cells]]));
  for (let round = 0; round < p.n * p.n; round++) {
    let changed = false;
    for (const [z, cells] of left) {
      const keep = cells.filter((c) => {
        const next = new Set([...stones, c]);
        if (light && round === 0) {
          const ev = evaluate(p, next);
          if (ev.doomed.size) return false;
          if (ev.torchState.includes('under')) {
            byNumber.add(z);
            return false;
          }
        }
        // A colour that would lose its last possible tile.
        if (round > 0) for (const [other, rest] of left) if (other !== z && rest.every((o) => near(p.n, o, c))) return false;
        return true;
      });
      if (keep.length !== cells.length) {
        left.set(z, keep);
        changed = true;
      }
    }
    for (const [z, cells] of left) if (cells.length === 1) return { cell: cells[0], reason, ...(reason === 'shadow' && byNumber.has(z) ? { numbers: true } : {}) };
    reason = 'room';
    if (!changed && round > 0) break;
  }
  const cell = p.seals.find((c) => !stones.has(c));
  return cell === undefined ? null : { cell, reason: 'room' };
}

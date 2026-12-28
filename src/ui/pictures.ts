// Small drawn pictures: the three rules as wrong/right pairs and one picture per element.
import type { Element } from '../game/logic/campaign.ts';

const FLAME = (x: number, y: number) => `<path d="M${x} ${y - 7}c3 4 4 5 4 8a4 4 0 0 1-8 0c0-2 1-3 2-4 0 2 1 2 2 2 0-2-1-4 0-6z" fill="var(--torch)"/>`;
const torch = (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="10" fill="var(--stone-2)" stroke="var(--gold)" stroke-width="1.5"/>${FLAME(x, y)}`;
/** Light as three strokes; an SVG blur would drop perfectly straight lines (their box has no height). */
const beam = (x1: number, y1: number, x2: number, y2: number) =>
  [
    ['var(--beam-glow)', 13, 0.28],
    ['var(--beam)', 6, 1],
    ['var(--beam-core)', 2.2, 1],
  ]
    .map(([color, width, opacity]) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width}" opacity="${opacity}" stroke-linecap="round"/>`)
    .join('');
/** A stone block, `s` wide, centred on x, y. */
const stone = (x: number, y: number, s = 24) =>
  `<g><rect x="${x - s / 2}" y="${y - s / 2 + 1.5}" width="${s}" height="${s}" rx="${s * 0.24}" fill="var(--block-lo)"/><rect x="${x - s / 2}" y="${y - s / 2 - 1}" width="${s}" height="${s - 1}" rx="${s * 0.24}" fill="var(--block)"/><path d="M${x} ${y - s * 0.24}l${s * 0.2} ${s * 0.22}-${s * 0.2} ${s * 0.22}-${s * 0.2}-${s * 0.22}z" fill="var(--block-ink)"/></g>`;

export type RuleId = 'color' | 'touch' | 'light';

/** One rule as a picture, broken (ok = false) or kept (ok = true). */
export function rulePicture(rule: RuleId, ok: boolean): string {
  const T = 30;
  const at = (k: number) => 4 + k * (T + 2);
  const tile = (x: number, y: number, fill: string) => `<rect x="${at(x)}" y="${at(y)}" width="${T}" height="${T}" rx="4" fill="${fill}"/>`;
  const put = (x: number, y: number) => stone(at(x) + T / 2, at(y) + T / 2);
  let body = '';
  if (rule === 'color') {
    // Two colours of three tiles; wrong: both stones on one colour.
    body = [0, 1, 2].map((x) => tile(x, 0, 'var(--zone-1)') + tile(x, 1, 'var(--zone-4)')).join('') + (ok ? put(0, 0) + put(2, 1) : put(0, 0) + put(2, 0));
  } else if (rule === 'touch') {
    body = [0, 1, 2].map((x) => tile(x, 0, 'var(--zone-3)') + tile(x, 1, 'var(--zone-0)')).join('') + (ok ? put(0, 0) + put(2, 1) : put(0, 0) + put(1, 1));
  } else {
    // The same row twice: a stone right by the torch leaves two dark tiles, at the end none.
    const y = 35;
    const row = (k: number, fill: string) => `<rect x="${26 + k * 26}" y="${y - 12}" width="24" height="24" rx="4" fill="${fill}"/>`;
    const lit = 'color-mix(in oklab, var(--zone-6) 72%, var(--beam))';
    const dark = 'color-mix(in oklab, var(--zone-6) 16%, #050403)';
    body = ok
      ? `${row(0, lit)}${row(1, lit)}${row(2, lit)}${torch(12, y)}${beam(23, y, 78, y)}${stone(90, y, 21)}`
      : `${row(0, lit)}${row(1, dark)}${row(2, dark)}${torch(12, y)}${beam(23, y, 26, y)}${stone(38, y, 21)}`;
  }
  const badge = ok
    ? '<circle cx="110" cy="35" r="11" fill="var(--ok-deep)"/><path d="M104.7 35.3l3.8 3.8 6.8-7.8" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'
    : '<circle cx="110" cy="35" r="11" fill="var(--danger-deep)"/><path d="M106 31l8 8m0-8l-8 8" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>';
  return `<svg viewBox="0 0 125 70" class="rule-pic ${ok ? 'good' : 'bad'}" aria-hidden="true">${body}${badge}</svg>`;
}

/** One picture for each new element. */
export function elementArt(e: Element): string {
  const tile = (x: number, y: number, fill = 'var(--floor)') => `<rect x="${x}" y="${y}" width="30" height="30" rx="5" fill="${fill}"/>`;
  const DARK = 'var(--dark-tile)';
  const wrap = (body: string) => `<svg viewBox="0 0 200 110" class="el-svg" aria-hidden="true">${body}</svg>`;
  if (e === 'reach')
    return wrap(`${tile(36, 40)}${tile(70, 40)}${tile(104, 40)}${tile(138, 40, DARK)}<circle cx="18" cy="55" r="13" fill="var(--stone-2)" stroke="var(--gold)" stroke-width="1.5"/>
      <text x="18" y="61" text-anchor="middle" font-size="17" font-weight="800" fill="var(--gold-hi)">2</text>${beam(32, 55, 102, 55)}${stone(119, 55, 26)}
      <text x="51" y="32" text-anchor="middle" font-size="15" font-weight="700" fill="var(--gold-hi)">1</text><text x="85" y="32" text-anchor="middle" font-size="15" font-weight="700" fill="var(--gold-hi)">2</text>`);
  if (e === 'mirror')
    return wrap(`${torch(18, 80)}${tile(36, 65)}${tile(70, 65)}${tile(104, 65, 'var(--stone-3)')}${tile(104, 31)}${tile(104, 0)}
      <line x1="108" y1="91" x2="130" y2="69" stroke="#e9f1ff" stroke-width="4"/>${beam(28, 80, 119, 80)}${beam(119, 80, 119, 4)}`);
  if (e === 'pillar')
    return wrap(`${torch(18, 55)}${tile(36, 40)}${tile(70, 40)}<rect x="104" y="40" width="30" height="30" rx="15" fill="#6d665f" stroke="#2a2725" stroke-width="3"/>${tile(138, 40, DARK)}${beam(28, 55, 100, 55)}`);
  if (e === 'prism')
    return wrap(`${torch(18, 55)}${tile(36, 40)}${tile(70, 40)}${tile(104, 40, 'var(--stone-3)')}${tile(104, 6)}${tile(104, 74)}
      <path d="M119 45l10 18h-20z" fill="#bfe3ff" stroke="#fff" stroke-width="1.5"/>${beam(28, 55, 119, 55)}${beam(119, 55, 119, 8)}${beam(119, 55, 119, 102)}`);
  return wrap(`${torch(18, 55)}${torch(119, 10)}${tile(36, 40)}${tile(70, 40)}${tile(104, 40, '#8a6a3a')}${tile(104, 74)}${tile(138, 40)}
    <circle cx="119" cy="55" r="9" fill="none" stroke="var(--gold-hi)" stroke-width="2.5"/>${beam(28, 55, 166, 55)}${beam(119, 20, 119, 102)}`);
}

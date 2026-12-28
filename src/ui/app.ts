// Screens and flow: home, play (campaign and daily), chambers, relics, settings.
import { CHAMBERS, type Element, LESSONS, STREAK_RELICS } from '../game/logic/campaign.ts';
import { dailyPuzzle, dailyVariant, msUntilNextUtcDay, utcDateOf } from '../game/logic/daily.ts';
import { type Place, type Wrong, closedTiles, explainNext, explainWrong, touchingStone, visibleWrong, wrongStones } from '../game/logic/explain.ts';
import { LESSON_SCRIPTS } from '../game/logic/lessons.ts';
import {
  HINT_PRICE,
  VAULT_AFTER,
  buyHint,
  chargeSlips,
  chamberComplete,
  chamberGoldCount,
  chamberSolvedCount,
  chamberUnlocked,
  completeDaily,
  completeLevel,
  dailyUnlocked,
  flamesFor,
  type Flames,
  currentStreak,
  grantHint,
  levelCount,
  levelKey,
  levelUnlocked,
  nextLevel,
  spendHint,
  type LevelRef,
  type Progress,
  type Slips,
} from '../game/logic/progress.ts';
import { type Puzzle, elementsOf, evaluate, rightCells, usesLight } from '../game/logic/torchlight.ts';
import type { Audio } from '../game/feedback/audio.ts';
import { type SaveData, type SaveHandle, adviceKey } from '../game/storage/save.ts';
import type { Turn } from '../game/storage/turn.ts';
import { campaign, dailyPools } from '../content/levels.ts';
import { type TextKey, chamberName, detectLanguage, language, relicName, setLanguage, t } from '../i18n/index.ts';
import { ENGLISH_ONLY } from '../platform/index.ts';
import type { PlatformAdapter } from '../platform/types.ts';
import { type Board, RIM, createBoard } from './board.ts';
import { icon } from './icons.ts';
import { elementArt, rulePicture } from './pictures.ts';

const ALL_RELICS = [...CHAMBERS.map((c) => c.relic), ...STREAK_RELICS.map((s) => s.relic)];
const IDLE_MS = 5000;
/** A second tap on the same tile this soon is a double click, not a change of mind. */
const DOUBLE_TAP_MS = 350;
/** Without hints and coins, a free hint comes after this long on a level. */
const FREE_HINT_MS = 120_000;
/** How long a wrong stone stays in a lesson, so the player sees what it does. */
const LESSON_LOOK_MS = 2300;
/** A player who does nothing gets the hand (lessons) or a reminder of the hint button (first chamber). */
const LESSON_HELP_MS = 6000;
const STUCK_MS = 25_000;
const DESKTOP_QUERY = '(min-width: 1000px) and (min-height: 560px)';

type Mode = { kind: 'level'; ref: LevelRef } | { kind: 'daily'; date: string; known: Element[] };

/** One sentence above the board and what it points at. */
interface Say {
  text: string;
  tone: 'say' | 'good' | 'bad';
  /** Tiles, torch and hand the sentence speaks about. */
  spot?: number[];
  torch?: number;
  hand?: number;
  /** Tiles crossed out only while this is said. */
  cross?: number[];
  /** Shown on purpose, not the player's fault: no alarm colours, and the tile to tap looks inviting. */
  calm?: boolean;
}

interface Play {
  mode: Mode;
  puzzle: Puzzle;
  board: Board;
  seals: Set<number>;
  marks: Set<number>;
  history: { seals: number[]; marks: number[] }[];
  hinted: boolean;
  slips: Slips;
  startedAt: number;
  tool: 'seal' | 'mark';
  done: boolean;
  started: boolean;
  /** Said until the next move; without it the line falls back to the goal or a visible fault. */
  say: Say | null;
  /** The hint is on the board right now. */
  hintShown: boolean;
  /** Advice already paid for on this board; the same advice again costs nothing. */
  paid: string[];
  /** The stone put down last, the one "this stone" means. */
  last: number;
  /** Lesson 3: the mistake on purpose has been made. */
  trapped: boolean;
  /** A lesson is showing what a wrong stone does; taps wait. */
  busy: boolean;
  /** The last stone put down, to ignore the second half of a double click. */
  put: { cell: number; at: number };
  /** When the wait for the next free hint started. */
  waitingSince: number;
}

export interface AppDeps {
  root: HTMLElement;
  platform: PlatformAdapter;
  save: SaveHandle;
  audio: Audio;
  /** Which of several open tabs plays. */
  turn: Turn;
  now: () => number;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

function formatCountdown(ms: number): string {
  const s = Math.floor(ms / 1000);
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

export function startApp({ root, platform, save, audio, turn, now }: AppDeps) {
  let play: Play | null = null;
  let clock = 0;
  let helpTimer = 0;
  let winTimer = 0;
  let lessonCoins = 0;
  const screen = document.createElement('main');
  screen.className = 'screen';
  const layer = document.createElement('div');
  layer.className = 'layer';
  root.append(screen, layer);

  // Ambient loops (torch flicker, beam glint, embers) hold still after a short idle,
  // so a board nobody touches does not keep repainting. See .idle in app.css.
  let idleTimer = 0;
  const wake = () => {
    document.documentElement.classList.remove('idle');
    window.clearTimeout(idleTimer);
    idleTimer = window.setTimeout(() => document.documentElement.classList.add('idle'), IDLE_MS);
  };
  for (const type of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(type, wake, { capture: true, passive: true });
  wake();

  const data = () => save.get();
  const progress = () => data().progress;
  const update = (patch: Partial<SaveData>) => save.set({ ...data(), ...patch });
  const setProgress = (p: Progress) => update({ progress: p });
  const reducedMotion = () => data().settings.reducedMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isDesktop = () => platform.deviceType() === 'desktop' || matchMedia(DESKTOP_QUERY).matches;

  function applySettings() {
    const s = data().settings;
    setLanguage(ENGLISH_ONLY ? 'en' : (s.language ?? detectLanguage(platform.locale(), navigator.languages)));
    document.documentElement.classList.toggle('reduce-motion', reducedMotion());
    audio.setEnabled(s.sound && !platform.portalMuted() && !adPlaying && !away);
    audio.setMusic(s.music);
    document.title = t('title');
  }
  let adPlaying = false;
  /** Another tab plays; this one waits under a window. */
  let away = false;
  platform.onPortalMutedChange(applySettings);

  /** Large boards only where 8x8 keeps 44 px cells. */
  const largeBoardFits = () => isDesktop() || Math.min(innerWidth - 24, innerHeight - 300) >= Math.ceil((8 + 2 * RIM) * 44);

  const dailyCache = new Map<string, Puzzle>();
  function puzzleOf(mode: Mode): Puzzle {
    if (mode.kind === 'level') return campaign[mode.ref.chamber].levels[mode.ref.level];
    const key = boardKey(mode);
    if (!dailyCache.has(key)) dailyCache.set(key, dailyPuzzle(mode.date, mode.known, dailyPools));
    return dailyCache.get(key)!;
  }
  const boardKey = (mode: Mode) => (mode.kind === 'daily' ? `daily/${mode.date}/${dailyVariant(mode.known)}` : levelKey(mode.ref));

  /** Elements the player has met: everything in the levels they solved. */
  function knownElements(): Element[] {
    const solved = progress().solved;
    const known = new Set<Element>();
    campaign.forEach((c, chamber) => c.levels.forEach((q, level) => levelKey({ chamber, level }) in solved && elementsOf(q).forEach((e) => known.add(e))));
    return [...known];
  }
  const todaysDaily = (): Mode => ({ kind: 'daily', date: utcDateOf(now()), known: knownElements() });

  function coinChip() {
    return `<span class="chip coins" data-coins>${icon('coins')}<b>${progress().coins}</b></span>`;
  }

  function leavePlay() {
    stageObserver.disconnect();
    window.clearTimeout(helpTimer);
    window.clearTimeout(winTimer);
    if (!play) return;
    platform.gameplayStop();
    play = null;
  }

  /** What had the focus before a window opened over it. */
  let focusBack: HTMLElement | null = null;

  /** Opens a window over the screen. The screen behind it takes no taps, keys or focus until it closes. */
  function openLayer(kind: string, html: string, focus = '[data-act=close]') {
    if (!layer.classList.contains('open')) focusBack = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    layer.className = `layer open ${kind}`;
    layer.innerHTML = html;
    screen.inert = true;
    layer.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
  }

  function closeLayer() {
    layer.replaceChildren();
    layer.className = 'layer';
    screen.inert = false;
    if (focusBack?.isConnected) focusBack.focus({ preventScroll: true });
    focusBack = null;
  }

  // ------------------------------------------------------------ other tabs
  /** The save as it was when this tab stepped aside. */
  let leftAt = '';

  function stepAside() {
    if (away) return;
    away = true;
    leftAt = JSON.stringify(data());
    window.clearTimeout(helpTimer);
    window.clearTimeout(winTimer);
    platform.gameplayStop();
    applySettings();
    openLayer('', `<div class="sheet small center" role="dialog" aria-modal="true" aria-label="${t('awayTitle')}">
      <h2>${t('awayTitle')}</h2><p>${t('awayText')}</p>
      <button class="btn-primary" data-act="takeover">${icon('play')}${t('awayPlay')}</button></div>`, '[data-act=takeover]');
    layer.querySelector('[data-act=takeover]')!.addEventListener('click', takeTurn);
  }

  /** This tab plays again: on the same board, or on what the other tab saved meanwhile. */
  function takeTurn() {
    turn.take();
    if (!away) return;
    away = false;
    applySettings();
    const same = JSON.stringify(data()) === leftAt;
    if (play && !play.done) {
      const { mode, history, seals, marks } = play;
      closeLayer();
      if (!same) {
        startPlay(mode);
        // The other tab changed something else (sound, coins): this board can still be undone.
        const kept = [...seals].every((c) => play!.seals.has(c)) && [...marks].every((c) => play!.marks.has(c));
        if (kept && seals.size === play.seals.size && marks.size === play.marks.size) {
          play.history = history;
          refreshPlay();
        }
        return;
      }
      if (play.started) platform.gameplayStart();
      waitForHelp();
    } else if (play || !same) showHome();
    else closeLayer();
  }
  turn.onLost(stepAside);

  // ----------------------------------------------------------------- home
  function showHome() {
    leavePlay();
    closeLayer();
    wake();
    const p = progress();
    const next = nextLevel(p);
    const today = utcDateOf(now());
    const dailyDone = p.daily.last === today;
    const dailyOpen = dailyUnlocked(p);
    const streak = currentStreak(p, today);
    const found = p.relics.length;
    screen.className = 'screen home';
    screen.innerHTML = `
      <header class="home-top">
        ${coinChip()}
        <button class="round" data-act="settings" aria-label="${t('settings')}">${icon('settings')}</button>
      </header>
      <section class="home-hero">
        <div class="logo">
          ${logoTitle()}
          <p>${t('tagline')}</p>
        </div>
        <div class="door-art" aria-hidden="true">
          <div class="door-halo"></div>
          <div class="door-ring"><div class="door-runes"></div></div>
          <div class="door-mini"></div>
        </div>
      </section>
      <nav class="home-actions">
        <div class="logo logo-desk" aria-hidden="true">${logoTitle()}<p>${t('tagline')}</p></div>
        <button class="play-medal" data-act="continue">
          <span class="pm-face">${icon('play', 'ic pm-ico')}<strong>${next ? t('continue') : t('chambers')}</strong></span>
          ${next ? `<small>${esc(chamberName(CHAMBERS[next.chamber].id))} ${next.level + 1}/${levelCount(next.chamber)}</small>` : ''}
        </button>
        ${
          dailyOpen
            ? `<button class="daily-card ${dailyDone ? 'done' : 'fresh'}" data-act="daily">
          <span class="medal-ico">${icon(dailyDone ? 'check' : 'diamond')}</span>
          <span class="txt"><strong>${t('daily')}</strong>
            <span data-countdown="${dailyDone ? 'solved' : 'ready'}">${dailyDone ? t('dailySolved', { time: formatCountdown(msUntilNextUtcDay(now())) }) : t('dailyReady')}${streak ? ` · ${t('streak', { n: streak })}` : ''}</span>
          </span>
          ${icon('chevron-right', 'ic go')}
        </button>`
            : `<button class="daily-card locked" data-act="daily" disabled>
          <span class="medal-ico">${icon('lock')}</span>
          <span class="txt"><strong>${t('daily')}</strong><span>${t('dailyLocked', { chamber: chamberName(CHAMBERS[0].id) })}</span></span>
        </button>`
        }
        <div class="row2">
          <button class="tile-btn" data-act="chambers">${icon('map')}<span>${t('chambers')}</span></button>
          <button class="tile-btn" data-act="relics" aria-label="${t('relics')} · ${t('relicsCount', { n: found, total: ALL_RELICS.length })}">${icon('amphora')}<span>${t('relics')}</span><em class="badge">${found}/${ALL_RELICS.length}</em></button>
        </div>
        ${save.isPersistent() ? '' : `<p class="note">${t('progressNotSaved')}</p>`}
      </nav>`;
    drawDoorMini(screen.querySelector('.door-mini')!);
    screen.querySelector('[data-act=continue]')!.addEventListener('click', () => {
      audio.play('tap');
      if (next) startLevel(next);
      else showChambers();
    });
    screen.querySelector('[data-act=daily]')!.addEventListener('click', () => {
      if (!dailyUnlocked(progress())) return;
      audio.play('tap');
      startPlay(todaysDaily());
    });
    screen.querySelector('[data-act=chambers]')!.addEventListener('click', () => (audio.play('tap'), showChambers()));
    screen.querySelector('[data-act=relics]')!.addEventListener('click', () => (audio.play('tap'), showRelics()));
    screen.querySelector('[data-act=settings]')!.addEventListener('click', () => showSettings());
    tickClock();
  }

  /** A decorative, solved board inside the temple door on the home screen. */
  function drawDoorMini(host: HTMLElement) {
    const p = campaign[1].levels[3];
    const board = createBoard(p, () => undefined);
    board.element.classList.add('static');
    board.element.inert = true;
    host.append(board.element);
    const seals = new Set(p.seals);
    board.update({ seals, marks: new Set(), evaluation: evaluate(p, seals) });
    const fit = () => board.layout(host.clientWidth, host.clientHeight);
    fit();
    requestAnimationFrame(() => {
      fit();
      board.ignite();
    });
  }

  /** The wait for the next treasure on a win sheet, or that it is already there. */
  function comeBack(date: string): string {
    const time = now();
    return utcDateOf(time) === date ? t('comeBack', { time: formatCountdown(msUntilNextUtcDay(time)) }) : t('dailyReady');
  }

  function tickClock() {
    window.clearInterval(clock);
    clock = window.setInterval(() => {
      const back = layer.querySelector<HTMLElement>('[data-comeback]');
      if (back) back.textContent = comeBack(back.dataset.comeback!);
      const el = screen.querySelector<HTMLElement>('[data-countdown=solved]');
      if (!el) return;
      const today = utcDateOf(now());
      if (progress().daily.last !== today) return showHome();
      el.textContent = `${t('dailySolved', { time: formatCountdown(msUntilNextUtcDay(now())) })} · ${t('streak', { n: currentStreak(progress(), today) })}`;
    }, 1000);
  }

  // ------------------------------------------------------------- chambers
  function showChambers() {
    leavePlay();
    closeLayer();
    const p = progress();
    screen.className = 'screen list';
    screen.innerHTML = `
      <header class="bar">
        <button class="round" data-act="home" aria-label="${t('back')}">${icon('chevron-left')}</button>
        <div class="mid"><strong>${t('chambers')}</strong></div>
        ${coinChip()}
      </header>
      <div class="map-scroll"><svg class="map-path" aria-hidden="true"><path d=""/><path class="done" d=""/></svg>
      <ol class="chamber-list chamber-map">${CHAMBERS.map((c, i) => {
        const open = chamberUnlocked(p, i);
        const tooSmall = c.largeBoard && !largeBoardFits();
        const solvedCount = chamberSolvedCount(p, i);
        const total = levelCount(i);
        const gold = chamberGoldCount(p, i);
        const note = !open ? (c.largeBoard ? t('lockedVault', { n: VAULT_AFTER }) : t('locked')) : tooSmall ? t('largeScreen') : `${solvedCount}/${total}`;
        const current = open && !tooSmall && !chamberComplete(p, i) && !c.largeBoard;
        return `<li class="${i % 2 ? 'right' : 'left'}"><button class="chamber ${open && !tooSmall ? '' : 'locked'} ${chamberComplete(p, i) ? 'complete' : ''} ${current ? 'current' : ''}" data-chamber="${i}" ${open && !tooSmall ? '' : 'disabled'}>
          <span class="chamber-relic">${icon(open ? c.relic : 'lock')}${c.largeBoard ? '' : `<em>${i + 1}</em>`}</span>
          <span class="chamber-txt"><strong>${esc(chamberName(c.id))}</strong><span>${note}${gold && gold === total ? ` · ${t('allGold')}` : ''}</span>
          <span class="chamber-bar"><i style="width:${(solvedCount / total) * 100}%"></i></span></span>
        </button></li>`;
      }).join('')}</ol></div>`;
    screen.querySelector('[data-act=home]')!.addEventListener('click', showHome);
    drawMapPath();
    screen.querySelector('.chamber.current')?.scrollIntoView({ block: 'center' });
    screen.querySelectorAll<HTMLButtonElement>('[data-chamber]').forEach((b) =>
      b.addEventListener('click', () => {
        audio.play('tap');
        showLevels(Number(b.dataset.chamber));
      }),
    );
  }

  /** The dashed path that winds through the chamber medallions; the walked part is gold. */
  function drawMapPath() {
    const scroll = screen.querySelector<HTMLElement>('.map-scroll');
    const svg = scroll?.querySelector<SVGSVGElement>('.map-path');
    if (!scroll || !svg) return;
    const box = scroll.getBoundingClientRect();
    const pts = [...scroll.querySelectorAll<HTMLElement>('.chamber-relic')].map((el) => {
      const r = el.getBoundingClientRect();
      return [r.left - box.left + r.width / 2, r.top - box.top + scroll.scrollTop + r.height / 2, el.closest('.chamber')!.classList.contains('complete') ? 1 : 0] as const;
    });
    svg.setAttribute('width', String(scroll.scrollWidth));
    svg.setAttribute('height', String(scroll.scrollHeight));
    const seg = (a: (typeof pts)[number], b: (typeof pts)[number]) => {
      const my = (a[1] + b[1]) / 2;
      return `M${a[0]} ${a[1]} C${a[0]} ${my} ${b[0]} ${my} ${b[0]} ${b[1]}`;
    };
    const all = pts.slice(1).map((b, k) => seg(pts[k], b)).join(' ');
    const walked = pts.slice(1).flatMap((b, k) => (pts[k][2] ? [seg(pts[k], b)] : [])).join(' ');
    const [base, done] = svg.querySelectorAll('path');
    base.setAttribute('d', all);
    done.setAttribute('d', walked);
  }

  function showLevels(chamber: number) {
    const p = progress();
    const c = CHAMBERS[chamber];
    openLayer('', `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(chamberName(c.id))}">
      <header class="sheet-head"><h2>${esc(chamberName(c.id))}</h2>
        <button class="round" data-act="close" aria-label="${t('close')}">${icon('x')}</button></header>
      <div class="level-grid">${Array.from({ length: levelCount(chamber) }, (_, level) => {
        const key = levelKey({ chamber, level });
        const solved = key in p.solved;
        const open = levelUnlocked(p, { chamber, level });
        return `<button class="level ${solved ? (p.solved[key] === 3 ? 'gold' : 'solved') : ''}" data-level="${level}" ${open ? '' : 'disabled'} aria-label="${level + 1}">
          ${open ? `<b>${level + 1}</b>` : icon('lock')}${solved ? `<i class="lv-flames">${flameRow(p.solved[key])}</i>` : ''}</button>`;
      }).join('')}</div></div>`);
    layer.querySelector('[data-act=close]')!.addEventListener('click', closeLayer);
    layer.querySelectorAll<HTMLButtonElement>('[data-level]').forEach((b) =>
      b.addEventListener('click', () => {
        audio.play('tap');
        startLevel({ chamber, level: Number(b.dataset.level) });
      }),
    );
  }

  // --------------------------------------------------------------- relics
  function showRelics() {
    leavePlay();
    closeLayer();
    const p = progress();
    screen.className = 'screen list';
    screen.innerHTML = `
      <header class="bar">
        <button class="round" data-act="home" aria-label="${t('back')}">${icon('chevron-left')}</button>
        <div class="mid"><strong>${t('relics')}</strong><span>${t('relicsCount', { n: p.relics.length, total: ALL_RELICS.length })}</span></div>
        ${coinChip()}
      </header>
      <div class="album">${ALL_RELICS.map((r) => {
        const owned = p.relics.includes(r);
        const chamber = CHAMBERS.find((c) => c.relic === r);
        const streak = STREAK_RELICS.find((s) => s.relic === r);
        const gilded = chamber && chamberGoldCount(p, CHAMBERS.indexOf(chamber)) === chamber.slots.length;
        const source = chamber ? chamberName(chamber.id) : t('streakRelic', { n: streak!.days });
        return `<div class="relic-card ${owned ? 'owned' : ''} ${gilded ? 'gilded' : ''}">
          <span class="relic-ico ${owned ? 'owned' : ''}">${icon(owned ? r : 'lock')}</span>
          <strong>${owned ? esc(relicName(r)) : '?'}</strong><span>${esc(source)}</span></div>`;
      }).join('')}</div>`;
    screen.querySelector('[data-act=home]')!.addEventListener('click', showHome);
  }

  // ------------------------------------------------------------- settings
  function showSettings() {
    // The win sheet is on its way and would close it again.
    if (play?.done) return;
    const s = data().settings;
    const inPlay = play !== null && !play.done;
    const toggle = (key: string, on: boolean, label: string) =>
      `<button class="toggle" data-set="${key}" role="switch" aria-checked="${on}"><span>${label}</span><i></i></button>`;
    openLayer('', `<div class="sheet small" role="dialog" aria-modal="true" aria-label="${t('settings')}">
      <header class="sheet-head"><h2>${t('settings')}</h2><button class="round" data-act="close" aria-label="${t('close')}">${icon('x')}</button></header>
      ${toggle('sound', s.sound, t('sound'))}
      ${toggle('music', s.music, t('music'))}
      ${toggle('reducedMotion', s.reducedMotion, t('reducedMotion'))}
      ${
        ENGLISH_ONLY
          ? ''
          : `<div class="seg" role="radiogroup" aria-label="${t('language')}">
        <span>${t('language')}</span>
        ${(['auto', 'en', 'cs'] as const)
          .map((l) => `<button role="radio" data-lang="${l}" aria-checked="${(s.language ?? 'auto') === l}">${l === 'auto' ? t('languageAuto') : l.toUpperCase()}</button>`)
          .join('')}
      </div>`
      }
      ${inPlay ? `<button class="btn-ghost wide" data-act="restart">${icon('rotate-ccw')}${t('restart')}</button>` : ''}
      ${inPlay ? `<button class="btn-ghost wide" data-act="home">${icon('chevron-left')}${t('home')}</button>` : ''}
    </div>`);
    platform.gameplayStop();
    const close = () => {
      closeLayer();
      if (play?.started && !play.done) platform.gameplayStart();
    };
    layer.querySelector('[data-act=close]')!.addEventListener('click', close);
    layer.querySelectorAll<HTMLButtonElement>('[data-set]').forEach((b) =>
      b.addEventListener('click', () => {
        const key = b.dataset.set as 'sound' | 'music' | 'reducedMotion';
        update({ settings: { ...data().settings, [key]: !data().settings[key] } });
        applySettings();
        b.setAttribute('aria-checked', String(data().settings[key]));
        audio.play('tap');
      }),
    );
    layer.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((b) =>
      b.addEventListener('click', () => {
        const l = b.dataset.lang;
        update({ settings: { ...data().settings, language: l === 'en' || l === 'cs' ? l : null } });
        applySettings();
        closeLayer();
        if (play) startPlay(play.mode);
        else showHome();
      }),
    );
    layer.querySelector('[data-act=restart]')?.addEventListener('click', () => {
      if (!play) return;
      const { mode, paid } = play;
      const boards = { ...data().boards };
      delete boards[boardKey(mode)];
      // Starting over gives the flames back, but advice already paid for stays paid.
      if (paid.length) boards[boardKey(mode)] = { seals: [], marks: [], hinted: false, shadows: 0, charged: [], paid };
      update({ boards });
      closeLayer();
      startPlay(mode);
    });
    layer.querySelector('[data-act=home]')?.addEventListener('click', showHome);
  }

  // ----------------------------------------------------------------- play
  function startLevel(ref: LevelRef) {
    startPlay({ kind: 'level', ref });
  }

  function startPlay(mode: Mode) {
    leavePlay();
    closeLayer();
    wake();
    // Coins still flying from the last win would cross the next screen (or its element card).
    document.querySelectorAll('.flying-coin').forEach((coin) => coin.remove());
    const puzzle = puzzleOf(mode);
    const lessonNo = lessonOf(mode);
    // Lessons are a few taps long and always start from the first sentence.
    let saved = lessonNo ? undefined : data().boards[boardKey(mode)];
    // A board saved on another version of this level can break the rules; it starts over.
    if (saved && evaluate(puzzle, new Set(saved.seals.filter((c) => puzzle.zones[c] >= 0))).clashing.size) saved = undefined;
    const board = createBoard(puzzle, onTile, onDrag);
    play = {
      mode,
      puzzle,
      board,
      seals: new Set(saved?.seals.filter((c) => puzzle.zones[c] >= 0) ?? []),
      marks: new Set(saved?.marks.filter((c) => puzzle.zones[c] >= 0) ?? []),
      history: [],
      hinted: saved?.hinted ?? false,
      slips: { count: saved?.shadows ?? 0, charged: saved?.charged ?? [] },
      startedAt: 0,
      tool: 'seal',
      done: false,
      started: false,
      say: null,
      hintShown: false,
      paid: saved?.paid ?? [],
      last: -1,
      trapped: false,
      busy: false,
      put: { cell: -1, at: 0 },
      waitingSince: now(),
    };
    const isDaily = mode.kind === 'daily';
    const chamber = mode.kind === 'level' ? CHAMBERS[mode.ref.chamber] : null;
    const title = lessonNo ? t('learnTitle') : isDaily ? t('daily') : esc(chamberName(chamber!.id));
    const sub = lessonNo ? t('learnStep', { n: lessonNo, total: LESSONS }) : mode.kind === 'level' ? t('levelOf', { n: mode.ref.level + 1, total: levelCount(mode.ref.chamber) }) : dayName(mode.date);
    const p = progress();
    // The first chamber stays bare: no crosses, coins, flames or relics to wonder about yet.
    const firstRoom = mode.kind === 'level' && mode.ref.chamber === 0;
    screen.className = `screen play ${isDaily ? 'is-daily' : ''} ${lessonNo ? 'lesson' : ''} ${firstRoom ? 'first-room' : ''}`;
    screen.innerHTML = `
      <aside class="side side-left">
        <section class="panel"><h3>${t('rulesTitle')}</h3>${rulesHtml(puzzle)}</section>
      </aside>
      <section class="main">
        <header class="bar">
          <button class="round" data-act="home" aria-label="${t('back')}">${icon('chevron-left')}</button>
          <div class="mid"><strong>${title}</strong><span>${sub}</span></div>
          <span class="chip flames-chip" data-flames title="${t('flamesHelp')}"></span>
          <button class="round" data-act="settings" aria-label="${t('settings')}">${icon('settings')}</button>
        </header>
        <div class="stage-wrap">
          <section class="goal">
            <p class="coach" data-coach aria-live="polite"></p>
            <ul class="checklist" data-checklist></ul>
          </section>
          <div class="stage" data-stage></div>
          <div class="status">${coinChip()}</div>
          ${mode.kind === 'level' ? `<div class="descent mini" aria-hidden="true" data-descent-mini>${descent(mode.ref)}</div>` : `<p class="daily-note">${icon('flame')}${currentStreak(p, mode.date) ? t('streak', { n: currentStreak(p, mode.date) }) : t('streakStart')}</p>`}
        </div>
        <div class="tools" data-tools-phone></div>
      </section>
      <aside class="side side-right">
        <section class="panel"><div class="tools" data-tools-desk></div>
          <p class="kbd">${icon('keyboard')} ${t('keys')}</p></section>
        ${chamber && !firstRoom ? `<section class="panel relic-panel"><p class="eyebrow">${t('relics')}</p><div class="relic-row"><span class="relic-ico ${p.relics.includes(chamber.relic) ? 'owned' : ''}">${icon(chamber.relic)}</span><strong>${esc(relicName(chamber.relic))}</strong></div></section>` : ''}
      </aside>`;
    const toolsHtml = `
      <button class="tool" data-act="undo">${icon('undo-2')}<span>${t('undo')}</span></button>
      ${firstRoom ? '' : `<button class="tool" data-tool="mark" aria-pressed="false">${icon('x')}<span>${t('mark')}</span></button>`}
      <button class="tool" data-act="rules">${icon('circle-question-mark')}<span>${t('rules')}</span></button>
      <button class="tool" data-act="hint">${icon('lightbulb')}<span>${t('hint')}</span><em class="badge" data-hints></em></button>`;
    screen.querySelector('[data-tools-phone]')!.innerHTML = toolsHtml;
    screen.querySelector('[data-tools-desk]')!.innerHTML = toolsHtml;
    screen.querySelector('[data-stage]')!.append(board.element);
    screen.querySelectorAll('[data-act=home]').forEach((b) => b.addEventListener('click', showHome));
    screen.querySelector('[data-act=settings]')!.addEventListener('click', showSettings);
    screen.querySelectorAll('[data-act=rules]').forEach((b) => b.addEventListener('click', () => showRules(puzzle)));
    screen.querySelectorAll('[data-act=undo]').forEach((b) => b.addEventListener('click', undo));
    screen.querySelectorAll('[data-act=hint]').forEach((b) => b.addEventListener('click', hint));
    screen.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) =>
      b.addEventListener('click', () => {
        if (!play) return;
        play.tool = play.tool === 'mark' ? 'seal' : 'mark';
        play.say = null;
        play.hintShown = false;
        audio.play('tap');
        refreshPlay();
      }),
    );
    if (lessonNo) lessonSay();
    refreshPlay();
    fitBoard();
    stageObserver.disconnect();
    stageObserver.observe(screen.querySelector('.stage-wrap')!);
    waitForHelp();
    const known = new Set(knownElements());
    const fresh = elementsOf(puzzle).find((e) => !known.has(e));
    if (fresh && !saved) showIntro(fresh);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        board.ignite();
        audio.play('ignite');
      }),
    );
  }

  function descent(ref: LevelRef): string {
    const p = progress();
    const lesson = lessonOf({ kind: 'level', ref }) > 0;
    return Array.from({ length: lesson ? LESSONS : levelCount(ref.chamber) }, (_, l) => {
      const key = levelKey({ chamber: ref.chamber, level: l });
      const state = key in p.solved ? (p.solved[key] === 3 ? 'gold' : 'done') : levelUnlocked(p, { chamber: ref.chamber, level: l }) ? '' : 'lock';
      return `<i class="${l === ref.level ? `now ${state}` : state}">${l + 1}</i>`;
    }).join('');
  }

  /** The three rules as wrong/right pictures, then the elements this board uses. */
  function rulesHtml(puzzle: Puzzle): string {
    const row = (art: string, text: string) => `<div class="rule-item">${art}<p>${text}</p></div>`;
    const pair = (rule: 'color' | 'touch' | 'light') => `<span class="rule-pair">${rulePicture(rule, false)}${rulePicture(rule, true)}</span>`;
    return `<div class="rules-list">${row(pair('color'), t('ruleColor'))}${row(pair('touch'), t('ruleTouch'))}${row(pair('light'), t('ruleLight'))}
      ${elementsOf(puzzle).map((e) => row(`<span class="rule-el">${elementArt(e)}</span>`, t(ELEMENT_TEXT[e]))).join('')}</div>`;
  }

  function showRules(puzzle: Puzzle) {
    if (play?.done) return;
    platform.gameplayStop();
    // The first chamber shows no flames on the board yet, so its rules do not speak of them.
    const flames = play?.mode.kind === 'level' && play.mode.ref.chamber === 0 ? '' : `<div class="rule-item flames-item"><span class="flames-chip chip">${flameRow(3)}</span><p>${t('flamesHelp')}</p></div>`;
    openLayer('', `<div class="sheet small with-rules" role="dialog" aria-modal="true" aria-label="${t('rulesTitle')}">
      <header class="sheet-head"><h2>${t('rulesTitle')}</h2><button class="round" data-act="close" aria-label="${t('close')}">${icon('x')}</button></header>
      <div class="rules-scroll">${rulesHtml(puzzle)}${flames}</div>
      <button class="btn-primary" data-act="close">${t('gotIt')}</button></div>`, '.btn-primary');
    layer.querySelectorAll('[data-act=close]').forEach((b) =>
      b.addEventListener('click', () => {
        closeLayer();
        if (play?.started && !play.done) platform.gameplayStart();
      }),
    );
  }

  function showIntro(element: Element) {
    openLayer('', `<div class="sheet small center intro" role="dialog" aria-modal="true" aria-label="${t(ELEMENT_NAME[element])}">
      <p class="eyebrow">${t('newElement')}</p>
      <div class="intro-art">${elementArt(element)}</div>
      <h2>${t(ELEMENT_NAME[element])}</h2><p>${t(ELEMENT_TEXT[element])}</p>
      <button class="btn-primary" data-act="close">${t('gotIt')}</button></div>`);
    layer.querySelector('[data-act=close]')!.addEventListener('click', () => {
      audio.play('tap');
      closeLayer();
    });
  }

  function fitBoard() {
    if (!play) return;
    const wrap = screen.querySelector<HTMLElement>('.stage-wrap');
    const stage = screen.querySelector<HTMLElement>('[data-stage]');
    if (!wrap || !stage) return;
    // In the short landscape layout the stage is its own grid cell; elsewhere it shares the column.
    if (getComputedStyle(wrap).display === 'contents') {
      play.board.layout(stage.clientWidth, stage.clientHeight);
      return;
    }
    const others = [...wrap.children].filter((el) => el !== stage) as HTMLElement[];
    const used = others.reduce((h, el) => h + el.offsetHeight, 0) + 14 * others.length;
    // The stage may bleed into the screen padding on phones (see .play .stage in app.css).
    play.board.layout(Math.max(wrap.clientWidth, stage.clientWidth), wrap.clientHeight - used);
  }

  // ---------------------------------------------------------------- coach
  const say = (key: TextKey, tone: Say['tone'] = 'say', more: Partial<Say> = {}, vars: Record<string, number> = {}): Say => ({ text: t(key, vars), tone, ...more });

  /**
   * The line for a stone that spoils something the player can see. `fix` says what to do
   * about it: put it elsewhere, or (when a hint points at the stone) take it away.
   */
  function sayWrong(w: Wrong, fix: 'fixMove' | 'fixTake' = 'fixMove'): Say {
    const line = wrongLine(w, fix);
    const last = (w.reason === 'full' && fix === 'fixMove') || (w.reason === 'number' && fix === 'fixMove');
    return last ? line : { ...line, text: `${line.text} ${t(fix)}` };
  }

  function wrongLine(w: Wrong, fix: 'fixMove' | 'fixTake'): Say {
    if (w.reason === 'full' && fix === 'fixTake') return say('wrongLater', 'bad', { spot: w.tiles });
    if (w.reason === 'dark') return say('wrongDark', 'bad', { spot: w.tiles });
    if (w.reason === 'number') return say('wrongNumber', 'bad', { torch: w.torch }, { n: play!.puzzle.torches[w.torch!].reach ?? 0 });
    if (w.reason === 'full') return say('wrongFull', 'bad', { spot: w.tiles });
    return say('wrongLater', 'bad');
  }

  /** The line for the next stone: where it goes and why nowhere else. */
  function sayNext(next: Place): Say {
    const { puzzle, seals } = play!;
    const color = puzzle.zones.flatMap((z, c) => (z === puzzle.zones[next.cell] && !puzzle.altars.includes(c) ? [c] : []));
    const more: Partial<Say> = { hand: next.cell };
    if (next.reason === 'dark') return say('whyDark', 'say', more);
    if (next.reason === 'number') {
      const n = puzzle.torches[next.torch!].reach ?? 0;
      return say(n ? 'whyNumber' : 'whyNumberZero', 'say', { ...more, torch: next.torch }, { n });
    }
    if (puzzle.rules === 'zones') return say('whyAny', 'say', { ...more, spot: color });
    if (next.reason === 'only') return say('whyOnly', 'say', { ...more, spot: color });
    const why = { shadow: next.numbers ? 'whyNumbers' : 'whyShadow', room: 'whyRoom', mixed: 'whyMixed', later: 'whyLater' } as const;
    return say(why[next.reason], 'say', { ...more, spot: color, cross: color.filter((c) => c !== next.cell && !seals.has(c)) });
  }

  /** What a lesson says at its current step. */
  function lessonSay() {
    if (!play) return;
    const script = LESSON_SCRIPTS[lessonOf(play.mode) - 1];
    const right = new Set(rightCells(play.puzzle));
    const stones = [...play.seals].filter((c) => right.has(c)).length;
    if (script.trap && !stones) play.say = play.trapped ? say(script.trap.fix, 'say', { hand: script.first, calm: true }) : say(script.start, 'say', { hand: script.trap.cell });
    else if (!stones) play.say = say(script.start, 'say', { hand: script.first });
    else {
      const next = stones === 1 ? script.next : (script.more ?? script.next);
      // The second lesson lights up the colour it speaks about once, then the player looks alone.
      const place = script.more && stones === 1 ? explainNext(play.puzzle, play.seals) : null;
      play.say = say(next, 'good', place ? { spot: sayNext(place).spot } : {});
    }
  }

  /** One tap in a lesson. A wrong stone shows what it does and goes back on its own. */
  function lessonTap(cell: number) {
    if (!play || play.busy) return;
    const current = play;
    const { puzzle, seals, board } = play;
    const script = LESSON_SCRIPTS[lessonOf(play.mode) - 1];
    const right = new Set(rightCells(puzzle));
    const started = [...seals].some((c) => right.has(c));
    const target = started ? null : script.trap && !play.trapped ? script.trap.cell : script.first;
    if (script.guided && target !== null && cell !== target) {
      play.say = { ...play.say!, text: t('tapHand') };
      refreshPlay();
      board.nudge();
      return;
    }
    if (seals.has(cell)) {
      board.nudge();
      return;
    }
    const twin = [...seals].find((c) => puzzle.zones[c] === puzzle.zones[cell]);
    const others = new Set([...seals].filter((c) => c !== twin));
    const blocker = touchingStone(puzzle, others, cell);
    if (blocker !== null) return refuse(cell, blocker, 'noTouch');
    if (twin !== undefined) seals.delete(twin);
    seals.add(cell);
    if (right.has(cell)) {
      audio.play('seal');
      navigator.vibrate?.(12);
      lessonSay();
      const ev = refreshPlay(cell);
      if (ev?.solved) solved();
      else waitForHelp();
      return;
    }
    // The lesson asked for this stone to show what it does, so nothing sounds or looks like a mistake.
    const isTrap = script.trap && !play.trapped && cell === script.trap.cell;
    audio.play(isTrap ? 'seal' : 'clash');
    const wrong = explainWrong(puzzle, seals, cell);
    if (isTrap) play.say = say(script.trap!.shown, 'say', { spot: wrong.tiles, calm: true });
    else play.say = wrong.reason === 'full' ? say('wrongRoom', 'bad', { spot: wrong.tiles }) : sayWrong(wrong);
    play.busy = true;
    refreshPlay(cell);
    window.clearTimeout(helpTimer);
    helpTimer = window.setTimeout(() => {
      if (play !== current) return;
      current.busy = false;
      if (isTrap) current.trapped = true;
      else {
        seals.delete(cell);
        if (twin !== undefined) seals.add(twin);
        audio.play('unseal');
      }
      lessonSay();
      refreshPlay();
      waitForHelp();
    }, LESSON_LOOK_MS);
  }

  /** A tile that takes no stone: it shakes, the stone in the way lights up, and nothing is lost. */
  function refuse(cell: number, blocker: number | null, key: 'noTouch' | 'noAltar') {
    if (!play) return;
    play.say = say(key, 'bad');
    play.hintShown = false;
    audio.play('clash');
    refreshPlay();
    play.board.flash(cell, 'no');
    if (blocker !== null) play.board.flash(blocker, 'blocker');
    waitForHelp();
  }

  /** Nobody stays stuck: lessons bring the hand with a reason, the first chamber points at the hint button. */
  function waitForHelp() {
    window.clearTimeout(helpTimer);
    if (!play || play.done || play.mode.kind !== 'level' || play.mode.ref.chamber !== 0) return;
    const current = play;
    const lesson = lessonOf(play.mode) > 0;
    helpTimer = window.setTimeout(
      () => {
        if (play !== current || current.done || current.busy || layer.classList.contains('open')) return;
        // The ambient loops hold still by now; the hand and the new sentence need them running.
        wake();
        if (!lesson) {
          if (current.say) return;
          current.say = say('stuck');
          screen.querySelectorAll('[data-act=hint]').forEach((b) => b.classList.add('call'));
        } else if (current.say?.hand === undefined) {
          const next = explainNext(current.puzzle, current.seals);
          if (!next) return;
          current.say = sayNext(next);
        }
        refreshPlay();
      },
      lesson ? LESSON_HELP_MS : STUCK_MS,
    );
  }

  /** The line above the board: what was just said, else a visible fault, else the goal. */
  function coachLine(): Say {
    const { say: said, puzzle, seals, mode } = play!;
    if (said) return said;
    if (play!.tool === 'mark') return say('crossOn');
    const wrong = visibleWrong(puzzle, seals);
    // Past the first chamber a colour without tiles is for the player to notice.
    if (wrong && (wrong.reason !== 'full' || (mode.kind === 'level' && mode.ref.chamber === 0))) {
      // "This stone" only when the stone just put down is to blame, not one from before.
      const blamed = wrongStones(puzzle, seals).includes(play!.last);
      return wrong.reason === 'dark' && !blamed ? say('wrongDarkOld', 'bad', { spot: wrong.tiles }) : sayWrong(wrong);
    }
    return say('goalFull');
  }

  function drawCoach(line: Say) {
    const el = screen.querySelector<HTMLElement>('[data-coach]');
    if (!el || (el.textContent === line.text && el.dataset.tone === line.tone)) return;
    el.textContent = line.text;
    el.dataset.tone = line.tone;
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  /** Stones placed and tiles still dark, once the lessons are over. */
  function drawChecklist(ev: ReturnType<typeof evaluate>) {
    const list = screen.querySelector<HTMLElement>('[data-checklist]');
    if (!play || !list || lessonOf(play.mode)) return;
    const p = play.puzzle;
    const zoneCount = Math.max(...p.zones) + 1;
    const darkCount = ev.dark.filter(Boolean).length;
    const items = [{ key: 'stones', ok: ev.sealedZones.size === zoneCount, bad: false, text: t('checkStones', { n: play.seals.size, total: zoneCount }) }];
    if (usesLight(p)) items.push({ key: 'lit', ok: darkCount === 0, bad: ev.doomed.size > 0, text: darkCount ? t('checkDark', { n: darkCount }) : t('checkLit') });
    const html = items
      .map((i) => `<li class="check ${i.ok ? 'ok' : ''} ${i.bad ? 'bad' : ''}" data-check="${i.key}">${icon(i.ok ? 'check' : i.bad ? 'x' : 'circle')}<span>${esc(i.text)}</span></li>`)
      .join('');
    if (list.innerHTML === html) return;
    const before = new Map([...list.querySelectorAll<HTMLElement>('[data-check]')].map((el) => [el.dataset.check, el.textContent]));
    list.innerHTML = html;
    list.querySelectorAll<HTMLElement>('[data-check]').forEach((el) => {
      if (before.size && before.get(el.dataset.check) !== el.textContent) el.classList.add('bump');
    });
  }

  function refreshPlay(changed?: number) {
    if (!play) return;
    const ev = evaluate(play.puzzle, play.seals);
    const line = coachLine();
    const closed = closedTiles(play.puzzle, play.seals);
    line.cross?.forEach((c) => closed.add(c));
    const shown = line.calm ? { ...ev, doomed: new Set<number>() } : ev;
    play.board.update({ seals: play.seals, marks: play.marks, evaluation: shown, closed, spot: new Set(line.spot), torch: line.torch }, changed);
    play.board.teach(play.done ? null : (line.hand ?? null), line.calm);
    if (!play.done) drawCoach(line);
    drawChecklist(ev);
    screen.querySelectorAll<HTMLElement>('[data-hints]').forEach((b) => (b.textContent = String(progress().hints)));
    const flames = screen.querySelector<HTMLElement>('[data-flames]');
    if (flames) {
      const f = flamesFor(play.slips.count, play.hinted);
      flames.innerHTML = flameRow(f);
      flames.setAttribute('aria-label', t('flamesLeft', { n: f }));
    }
    screen.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
      const on = b.dataset.tool === play!.tool;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    screen.querySelectorAll<HTMLButtonElement>('[data-act=undo]').forEach((b) => (b.disabled = play!.history.length === 0 || play!.done));
    screen.querySelectorAll<HTMLElement>('[data-coins] b').forEach((b) => (b.textContent = String(progress().coins)));
    return ev;
  }

  function persistBoard() {
    if (!play || lessonOf(play.mode)) return;
    update({
      boards: { ...data().boards, [boardKey(play.mode)]: { seals: [...play.seals], marks: [...play.marks], hinted: play.hinted, shadows: play.slips.count, charged: play.slips.charged, paid: play.paid } },
    });
  }

  function pushHistory() {
    play!.history.push({ seals: [...play!.seals], marks: [...play!.marks] });
    if (play!.history.length > 200) play!.history.shift();
  }

  function beginGameplay() {
    if (!play || play.started) return;
    play.started = true;
    play.startedAt = now();
    platform.gameplayStart();
  }

  /** A stone dragged onto another tile: the same as a tap there, as long as it stays on its colour. */
  function onDrag(from: number, to: number) {
    if (!play || play.done || play.busy || !play.seals.has(from)) return;
    if (play.puzzle.zones[from] !== play.puzzle.zones[to]) {
      play.say = { ...say('ownColor', 'bad'), hand: play.say?.hand };
      // The sentence of a hint is gone, so asking again brings it back (it is paid for).
      play.hintShown = false;
      audio.play('clash');
      refreshPlay();
      return;
    }
    play.tool = 'seal';
    onTile(to, false);
  }

  function onTile(cell: number, alt: boolean) {
    if (!play || play.done) return;
    beginGameplay();
    if (!alt && play.put.cell === cell && now() - play.put.at < DOUBLE_TAP_MS) return;
    if (lessonOf(play.mode)) return lessonTap(cell);
    const { puzzle } = play;
    const markMode = alt || play.tool === 'mark';
    // One stone per colour: a tap elsewhere on the colour moves its stone there.
    const twin = [...play.seals].find((c) => c !== cell && puzzle.zones[c] === puzzle.zones[cell]);
    if (!markMode && !play.seals.has(cell)) {
      if (puzzle.altars.includes(cell)) return refuse(cell, null, 'noAltar');
      const blocker = touchingStone(puzzle, new Set([...play.seals].filter((c) => c !== twin)), cell);
      if (blocker !== null) return refuse(cell, blocker, 'noTouch');
    }
    pushHistory();
    moved();
    const before = faults(evaluate(puzzle, play.seals));
    const sealsBefore = new Set(play.seals);
    let placed = false;
    if (markMode) {
      if (play.marks.has(cell)) play.marks.delete(cell);
      else {
        play.seals.delete(cell);
        play.marks.add(cell);
      }
      audio.play('mark');
    } else if (play.seals.has(cell)) {
      play.seals.delete(cell);
      audio.play('unseal');
    } else {
      if (twin !== undefined) play.seals.delete(twin);
      play.marks.delete(cell);
      play.seals.add(cell);
      play.last = cell;
      placed = true;
    }
    const ev = refreshPlay(placed ? cell : undefined);
    const shadow = !!ev && faults(ev) > before;
    if (placed) {
      play.put = { cell, at: now() };
      audio.play(shadow ? 'clash' : 'seal');
      if (!shadow) navigator.vibrate?.(12);
    }
    settleSlips(sealsBefore, shadow);
    persistBoard();
    if (ev?.solved) solved();
    else waitForHelp();
  }

  /** A real move ends whatever was being said. */
  function moved() {
    if (!play) return;
    play.say = null;
    play.hintShown = false;
    play.last = -1;
    play.put = { cell: -1, at: 0 };
    screen.querySelectorAll('[data-act=hint]').forEach((b) => b.classList.remove('call'));
  }

  /** Charges the flames for wrong seals after a move, and shows which seal cost them. */
  function settleSlips(before: ReadonlySet<number>, faultsRose: boolean) {
    if (!play) return;
    const was = play.slips;
    const rightList = rightCells(play.puzzle);
    play.slips = chargeSlips(rightList, before, play.seals, faultsRose, was);
    if (play.slips.count === was.count) return;
    refreshPlay();
    const right = new Set(rightList);
    const takenBack = [...before].filter((c) => !play!.seals.has(c) && !right.has(c) && !was.charged.includes(c));
    const exposed = play.slips.charged.filter((c) => !was.charged.includes(c));
    for (const c of [...takenBack, ...exposed]) play.board.flash(c, 'slip');
    const chip = screen.querySelector<HTMLElement>('[data-flames]');
    chip?.classList.remove('lost');
    void chip?.offsetWidth;
    chip?.classList.add('lost');
  }

  function undo() {
    if (!play || play.done) return;
    const last = play.history.pop();
    if (!last) return;
    moved();
    const before = faults(evaluate(play.puzzle, play.seals));
    const sealsBefore = new Set(play.seals);
    play.seals = new Set(last.seals);
    play.marks = new Set(last.marks);
    audio.play('unseal');
    const ev = refreshPlay();
    settleSlips(sealsBefore, !!ev && faults(ev) > before);
    persistBoard();
  }

  /**
   * A hint says why and points the hand; the player makes the move. First a wrong stone,
   * else the easiest next one. In the first chamber hints are free, and so is advice
   * already paid for, whatever else changed on the board since.
   */
  function hint() {
    if (!play || play.done || away || lessonOf(play.mode)) return;
    if (play.hintShown) return play.board.nudge();
    const { puzzle, seals, mode } = play;
    const wrong = wrongStones(puzzle, seals)[0];
    const next = wrong === undefined ? explainNext(puzzle, seals) : null;
    if (wrong === undefined && !next) return;
    const advice = next ? adviceKey(next.cell, false) : adviceKey(wrong, true);
    if (!(mode.kind === 'level' && mode.ref.chamber === 0) && !play.paid.includes(advice)) {
      const spent = spendHint(progress());
      if (spent) setProgress(spent);
      else if (freeHintIn() > 0) return showHintSheet();
      else play.waitingSince = now();
      play.paid = [...play.paid, advice].slice(-200);
    }
    beginGameplay();
    moved();
    play.hinted = true;
    play.hintShown = true;
    // The hand wants a stone, not a cross.
    play.tool = 'seal';
    play.say = next ? sayNext(next) : { ...sayWrong(explainWrong(puzzle, seals, wrong), 'fixTake'), hand: wrong };
    audio.play('hint');
    refreshPlay();
    play.board.flash(next ? next.cell : wrong, next ? 'hint' : 'remove');
    persistBoard();
  }

  /** Time left to a free hint; never for a player who can buy one. */
  const freeHintIn = () => (progress().coins >= HINT_PRICE ? Infinity : Math.max(0, FREE_HINT_MS - (now() - play!.waitingSince)));

  function showHintSheet() {
    const canBuy = progress().coins >= HINT_PRICE;
    const ads = platform.rewardedAdsOffered();
    platform.gameplayStop();
    const resume = () => {
      if (!away && play?.started && !play.done) platform.gameplayStart();
    };
    const waiting = () => `${t('needCoins', { price: HINT_PRICE, coins: progress().coins })} ${t('freeHint', { time: formatCountdown(freeHintIn()).slice(3) })}`;
    openLayer('', `<div class="sheet small center" role="dialog" aria-modal="true" aria-label="${t('noHintsTitle')}">
      <span class="sheet-ico">${icon('lightbulb')}</span>
      <h2>${t('noHintsTitle')}</h2><p data-wait>${canBuy ? t(ads ? 'noHintsBodyAds' : 'noHintsBody') : waiting()}</p>
      <button class="btn-primary" data-act="buy" ${canBuy ? '' : 'disabled'}>${icon('coins')}${t('buyHint', { price: HINT_PRICE })}</button>
      ${ads ? `<button class="btn-ghost" data-act="ad">${icon('film')}${t('watchAd')}</button>` : ''}
      <button class="btn-ghost" data-act="close">${t('notNow')}</button></div>`, canBuy ? '[data-act=buy]' : '[data-act=close]');
    if (!canBuy) {
      // The wait runs down in front of the player and ends in the hint itself.
      const text = layer.querySelector<HTMLElement>('[data-wait]')!;
      const buy = layer.querySelector<HTMLButtonElement>('[data-act=buy]')!;
      const tick = window.setInterval(() => {
        if (!text.isConnected) return window.clearInterval(tick);
        if (freeHintIn() > 0) return void (text.textContent = waiting());
        window.clearInterval(tick);
        text.textContent = t('freeHintReady');
        buy.innerHTML = `${icon('lightbulb')}${t('takeHint')}`;
        buy.dataset.act = 'free';
        buy.disabled = false;
        buy.focus({ preventScroll: true });
      }, 500);
    }
    layer.querySelector('[data-act=close]')!.addEventListener('click', () => {
      closeLayer();
      resume();
    });
    layer.querySelector('[data-act=buy]')!.addEventListener('click', (e) => {
      if ((e.currentTarget as HTMLElement).dataset.act === 'buy') {
        const bought = buyHint(progress());
        if (!bought) return;
        setProgress(bought);
        audio.play('coin');
      }
      closeLayer();
      resume();
      hint();
    });
    layer.querySelector('[data-act=ad]')?.addEventListener('click', async () => {
      closeLayer();
      const requestedOn = play;
      // The hint belongs to the board it was asked on. After leaving that board it stays banked.
      // A late reward (the ad outlived the adapter's limit) also waits in the bank while a sheet is open.
      const reward = (late: boolean) => {
        setProgress(grantHint(progress()));
        if (play && play === requestedOn && !play.done && !(late && layer.classList.contains('open'))) {
          refreshPlay();
          hint();
        } else screen.querySelectorAll<HTMLElement>('[data-hints]').forEach((b) => (b.textContent = String(progress().hints)));
      };
      const completed = await platform.rewardedAd(
        () => {
          adPlaying = true;
          applySettings();
        },
        () => reward(true),
      );
      adPlaying = false;
      applySettings();
      resume();
      if (completed) reward(false);
    });
  }

  function solved() {
    if (!play) return;
    const current = play;
    current.done = true;
    platform.gameplayStop();
    const boards = { ...data().boards };
    delete boards[boardKey(current.mode)];
    update({ boards, onboarded: true });
    current.board.celebrate();
    sparkBurst(current.board.element);
    audio.play('solve');
    navigator.vibrate?.([20, 40, 30]);
    refreshPlay();
    const delay = reducedMotion() ? 150 : 1100;
    if (current.mode.kind === 'daily') {
      const flames = flamesFor(current.slips.count, current.hinted);
      const { progress: p, reward } = completeDaily(progress(), current.mode.date, flames);
      setProgress(p);
      if (flames === 3 && reward.counted) platform.happytime();
      const seconds = Math.round((now() - (current.startedAt || now())) / 1000);
      const { date } = current.mode;
      winTimer = window.setTimeout(() => showSolved({ coins: reward.coins, flames, slips: current.slips.count, relic: reward.relic, hints: 0, daily: reward.streak, date, seconds }), delay);
      return;
    }
    const ref = current.mode.ref;
    const flames = flamesFor(current.slips.count, current.hinted);
    const { progress: p, reward } = completeLevel(progress(), ref, flames);
    setProgress(p);
    const mini = screen.querySelector<HTMLElement>('[data-descent-mini]');
    if (mini) mini.innerHTML = descent(ref);
    const lesson = lessonOf(current.mode);
    if (lesson) {
      // Lessons run into each other: a word of praise, then the next one opens by itself.
      lessonCoins += reward.coins;
      drawCoach(say((['praise1', 'praise2', 'praise3'] as const)[lesson % 3], 'good'));
      winTimer = window.setTimeout(
        () => {
          if (lesson < LESSONS) startLevel({ chamber: 0, level: lesson });
          else showLearned();
        },
        reducedMotion() ? 900 : 1500,
      );
      return;
    }
    if (reward.relic) platform.happytime();
    winTimer = window.setTimeout(() => showSolved({ coins: reward.coins, flames, slips: current.slips.count, relic: reward.relic, hints: reward.hints, daily: null, ref }), delay);
  }

  /** After the last lesson: the three rules once more, then the first real level. */
  function showLearned() {
    openLayer('solved-layer', `<div class="sheet solved center learned with-rules" role="dialog" aria-modal="true" aria-label="${t('learnedTitle')}">
        <h2>${t('learnedTitle')}</h2><p>${t('learnedText')}</p>
        <div class="rules-scroll">${rulesHtml(campaign[0].levels[LESSONS - 1])}</div>
        ${lessonCoins ? `<p class="reward" data-reward>${icon('coins')}<b>${t('coinsPlus', { n: lessonCoins })}</b></p>` : ''}
        <button class="btn-primary" data-act="next">${t('learnedPlay')}${icon('chevron-right')}</button>
      </div>`, '[data-act=next]');
    lessonCoins = 0;
    layer.querySelector('[data-act=next]')!.addEventListener('click', () => {
      audio.play('tap');
      startLevel({ chamber: 0, level: LESSONS });
    });
  }

  function showSolved(r: { coins: number; flames: Flames; slips: number; relic: string | null; hints: number; daily: number | null; ref?: LevelRef; date?: string; seconds?: number }) {
    if (!play) return;
    const ref = r.ref;
    const chamberDone = ref !== undefined && r.relic !== null;
    const next = ref ? followUp(ref) : null;
    const relicBlock = r.relic
      ? `<div class="relic-reveal"><div class="rays"></div><span class="relic-ico big owned">${icon(r.relic)}</span></div>
         <p class="eyebrow">${chamberDone ? t('chamberOpened') : t('relicFound')}</p><h2>${esc(relicName(r.relic))}</h2>
         ${chamberDone ? `<p class="bonus">${t('relicBonus', { hints: r.hints })}</p>` : ''}`
      : `<div class="burst-wrap"><div class="rays"></div><div class="seal-burst">${icon('sun', 'ic burst')}</div></div><h2>${r.daily !== null ? t('dailyDone') : t('solvedTitle')}</h2>`;
    openLayer(`solved-layer ${r.relic ? 'with-relic' : ''}`, `<div class="doors" aria-hidden="true"><i class="door-l"></i><i class="door-r"></i><i class="door-light"></i></div>
      <div class="sheet solved center" role="dialog" aria-modal="true">
        ${relicBlock}
        <div class="flames-big" aria-label="${t('flamesLeft', { n: r.flames })}">${flameRow(r.flames)}</div>
        <p class="edition ${r.flames === 3 ? 'gold' : ''}">${editionText(r.flames, r.slips)}</p>
        ${r.coins ? `<p class="reward" data-reward>${icon('coins')}<b>${t('coinsPlus', { n: r.coins })}</b></p>` : ''}
        ${r.daily !== null ? `<p class="streak-line">${icon('flame')}${t('streakDays', { n: r.daily })} · <span data-comeback="${r.date}">${comeBack(r.date!)}</span></p>
          <button class="btn-ghost slim" data-act="copy">${icon('copy')}<span>${t('copyResult')}</span></button>` : dailyStrip()}
        <div class="solved-actions">
          ${next ? `<button class="btn-primary" data-act="next">${t('next')}${icon('chevron-right')}</button>` : ''}
          <button class="btn-ghost" data-act="${r.daily !== null ? 'home' : 'chambers'}">${r.daily !== null ? t('home') : t('toChambers')}</button>
        </div>
      </div>`, next ? '[data-act=next]' : '.solved-actions button');
    if (r.relic) window.setTimeout(() => audio.play('relic'), reducedMotion() ? 0 : 450);
    flyCoins(r.coins);
    const nextBtn = layer.querySelector<HTMLButtonElement>('[data-act=next]');
    nextBtn?.addEventListener('click', async () => {
      if (!next) return;
      nextBtn.disabled = true;
      // A midgame break only between chambers, never inside one.
      if (chamberDone) {
        await platform.midgameAd(() => {
          adPlaying = true;
          applySettings();
        });
        adPlaying = false;
        applySettings();
      }
      startLevel(next);
    });
    layer.querySelector('[data-act=chambers]')?.addEventListener('click', showChambers);
    layer.querySelector('[data-act=home]')?.addEventListener('click', showHome);
    layer.querySelector('[data-act=daily]')?.addEventListener('click', () => startPlay(todaysDaily()));
    const copy = layer.querySelector<HTMLButtonElement>('[data-act=copy]');
    copy?.addEventListener('click', async () => {
      const mm = Math.floor((r.seconds ?? 0) / 60);
      const ss = String((r.seconds ?? 0) % 60).padStart(2, '0');
      const text = `${t('title')} · ${t('daily')} ${r.date} · ${'🔥'.repeat(r.flames)}${'▫️'.repeat(3 - r.flames)} · ${mm}:${ss} · ${t('streak', { n: r.daily ?? 0 })}`;
      try {
        await navigator.clipboard.writeText(text);
        copy.querySelector('span')!.textContent = t('copied');
      } catch {
        // Clipboard access can be refused inside a portal iframe; show the text so it can be copied by hand.
        copy.outerHTML = `<p class="copy-text">${esc(text)}</p>`;
      }
    });
  }

  /** The daily treasure and streak, shown after every campaign win (no notifications on web portals). */
  function dailyStrip(): string {
    const today = utcDateOf(now());
    const done = progress().daily.last === today;
    const streak = currentStreak(progress(), today);
    if (!dailyUnlocked(progress()))
      return `<p class="daily-mini locked">${icon('lock')}<span>${t('daily')} · ${t('dailyLocked', { chamber: chamberName(CHAMBERS[0].id) })}</span></p>`;
    return `<button class="daily-mini ${done ? 'done' : ''}" data-act="${done ? 'none' : 'daily'}" ${done ? 'disabled' : ''}>
      <span class="medal-ico sm">${icon(done ? 'check' : 'diamond')}</span>
      <span>${t('daily')} · ${done ? t('dailySolved', { time: formatCountdown(msUntilNextUtcDay(now())) }) : t('dailyReady')}${streak ? ` · ${t('streak', { n: streak })}` : ''}</span></button>`;
  }

  function followUp(ref: LevelRef): LevelRef | null {
    const p = progress();
    if (ref.level + 1 < levelCount(ref.chamber)) return { chamber: ref.chamber, level: ref.level + 1 };
    if (CHAMBERS[ref.chamber].largeBoard) return null;
    return nextLevel(p);
  }

  /** Golden sparks fly out of the board when the light holds. */
  function sparkBurst(from: HTMLElement) {
    if (reducedMotion()) return;
    const box = from.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    for (let i = 0; i < 36; i++) {
      const spark = document.createElement('i');
      spark.className = 'spark';
      spark.style.left = `${cx}px`;
      spark.style.top = `${cy}px`;
      document.body.append(spark);
      const angle = (i / 36) * Math.PI * 2 + (i % 3) * 0.2;
      const dist = box.width * (0.35 + ((i * 37) % 23) / 40);
      const anim = spark.animate(
        [
          { transform: 'translate(-50%,-50%) scale(1)', opacity: 1 },
          { transform: `translate(calc(-50% + ${Math.cos(angle) * dist}px), calc(-50% + ${Math.sin(angle) * dist + 40}px)) scale(.2)`, opacity: 0 },
        ],
        { duration: 900 + (i % 5) * 120, easing: 'cubic-bezier(.2,.7,.3,1)', delay: 120 + (i % 4) * 40 },
      );
      anim.onfinish = () => spark.remove();
    }
  }

  function flyCoins(amount: number) {
    const from = layer.querySelector<HTMLElement>('[data-reward]');
    const to = screen.querySelector<HTMLElement>('[data-coins]');
    if (!amount || !from || !to || reducedMotion()) return;
    const a = from.getBoundingClientRect();
    const b = to.getBoundingClientRect();
    const count = Math.min(8, 3 + Math.floor(amount / 10));
    to.querySelector('b')!.textContent = String(progress().coins - amount);
    for (let i = 0; i < count; i++) {
      const coin = document.createElement('i');
      coin.className = 'flying-coin';
      document.body.append(coin);
      const dx = b.left + b.width / 2 - (a.left + a.width / 2);
      const dy = b.top + b.height / 2 - (a.top + a.height / 2);
      coin.style.left = `${a.left + a.width / 2}px`;
      coin.style.top = `${a.top + a.height / 2}px`;
      const wobble = (i - count / 2) * 14;
      const anim = coin.animate(
        [
          { transform: 'translate(-50%,-50%) scale(.6)', opacity: 0 },
          { transform: `translate(calc(-50% + ${wobble}px), calc(-50% - 40px)) scale(1)`, opacity: 1, offset: 0.25 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.7)`, opacity: 1 },
        ],
        { duration: 900, delay: 500 + i * 70, easing: 'cubic-bezier(.5,0,.6,1)', fill: 'both' },
      );
      anim.onfinish = () => {
        coin.remove();
        if (i === count - 1) to.querySelector('b')!.textContent = String(progress().coins);
        audio.play('coin');
        to.classList.remove('bump');
        void to.offsetWidth;
        to.classList.add('bump');
      };
    }
  }

  // ------------------------------------------------------------- keyboard
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Keys the game owns must never scroll the portal page around the iframe.
    if (e.key === ' ' || e.key.startsWith('Arrow')) {
      if (!(document.activeElement instanceof HTMLButtonElement) || e.key !== ' ' || document.activeElement.classList.contains('tile')) e.preventDefault();
    }
    if (layer.classList.contains('open')) {
      if (e.key === 'Tab') {
        // Tab goes round inside the window; inside a portal's iframe it would leave the game.
        const stops = [...layer.querySelectorAll<HTMLElement>('button:not(:disabled)')].filter((b) => b.offsetParent !== null);
        const at = stops.indexOf(document.activeElement as HTMLElement);
        const last = stops.length - 1;
        if (at < 0 || at === (e.shiftKey ? 0 : last)) {
          e.preventDefault();
          stops[e.shiftKey ? last : 0]?.focus({ preventScroll: true });
        }
      }
      if (e.key === 'Escape') layer.querySelector<HTMLButtonElement>('[data-act=close]')?.click();
      return;
    }
    if (!play || play.done) return;
    const board = play.board;
    const n = play.puzzle.n;
    const c = board.focusedCell();
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -n, ArrowDown: n };
    if (e.key in moves) {
      e.preventDefault();
      const x = c % n;
      let next = c + moves[e.key];
      if ((e.key === 'ArrowLeft' && x === 0) || (e.key === 'ArrowRight' && x === n - 1)) next = c;
      if (next < 0 || next >= n * n) next = c;
      board.focusCell(next);
      return;
    }
    const key = e.key.toLowerCase();
    if (key === ' ' || key === 'enter' || key === 's') {
      const active = document.activeElement;
      if (active instanceof HTMLButtonElement && !active.classList.contains('tile')) return;
      e.preventDefault();
      if (play.puzzle.zones[c] >= 0) onTile(c, false);
    } else if (key === 'x' || key === 'm') {
      e.preventDefault();
      if (play.puzzle.zones[c] >= 0) onTile(c, true);
    } else if (key === 'z' || key === 'backspace' || key === 'u') {
      e.preventDefault();
      undo();
    } else if (key === 'h') {
      e.preventDefault();
      hint();
    }
  });

  const stageObserver = new ResizeObserver(() => fitBoard());
  let resizeFrame = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      fitBoard();
      drawMapPath();
    });
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) takeTurn();
    if (!play?.started || play.done) return;
    if (document.hidden) platform.gameplayStop();
    else if (!layer.classList.contains('open')) platform.gameplayStart();
  });

  // Unfinished boards of past daily treasures can never be finished; drop them.
  const today = `daily/${utcDateOf(now())}/`;
  const boards = Object.fromEntries(Object.entries(data().boards).filter(([key]) => !key.startsWith('daily/') || key.startsWith(today)));
  if (Object.keys(boards).length !== Object.keys(data().boards).length) update({ boards });

  // A tab restored in the background waits until someone looks at it.
  if (!document.hidden) turn.take();
  applySettings();
  // A new player lands straight in the first level; everyone else on the home screen.
  if (!data().onboarded) startLevel({ chamber: 0, level: 0 });
  else showHome();
}

/** The name in two lines: the last word carries the weight. */
function logoTitle(): string {
  const words = t('title').split(' ');
  const last = words.pop();
  return `<h1 aria-label="${t('title')}"><span>${words.join(' ')}</span><b>${last}</b></h1>`;
}

/** "December 28" for a UTC date key. */
function dayName(date: string): string {
  return new Intl.DateTimeFormat(language() === 'cs' ? 'cs-CZ' : 'en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

/** Lesson number (from 1) of the drawn lessons that open the first chamber, else 0. */
function lessonOf(mode: Mode): number {
  return mode.kind === 'level' && mode.ref.chamber === 0 && mode.ref.level < LESSONS ? mode.ref.level + 1 : 0;
}

const ELEMENT_TEXT = { reach: 'ruleReach', mirror: 'ruleMirror', pillar: 'rulePillar', prism: 'rulePrism', altar: 'ruleAltar' } as const;
const ELEMENT_NAME = { reach: 'elReach', mirror: 'elMirror', pillar: 'elPillar', prism: 'elPrism', altar: 'elAltar' } as const;

/** The result line: gold, or what the flames went on. */
function editionText(flames: Flames, slips: number): string {
  if (flames === 3) return t('goldEdition');
  if (slips === 0) return t('flamesHint');
  return t('flamesSlips', { n: flames, slips });
}

/** Visible faults: clashing seals, torches starved below their number, dark tiles that can no longer be sealed. */
function faults(ev: ReturnType<typeof evaluate>): number {
  return ev.clashing.size + ev.torchState.filter((s) => s === 'under').length + ev.doomed.size;
}

function flameRow(flames: number): string {
  return [1, 2, 3].map((k) => `<span class="fl ${k <= flames ? 'on' : ''}">${icon('flame')}</span>`).join('');
}

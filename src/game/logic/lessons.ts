// What each of the five drawn lessons says and where its hand points. Pure data; the screen
// plays it (src/ui/app.ts). Boards: LESSON_BOARDS in campaign.ts, in the same order.

export type LessonText =
  | 'lesson1Start' | 'lesson1Next'
  | 'lesson2Start' | 'lesson2Next' | 'lesson2More'
  | 'lesson3Start' | 'lesson3Dark' | 'lesson3Move' | 'lesson3Next'
  | 'lesson4Start' | 'lesson4Next'
  | 'lesson5Start' | 'lesson5Next';

export interface LessonScript {
  /** Said before the first tap. */
  start: LessonText;
  /** Where the hand shows the first tap. */
  first: number;
  /** Only the tile under the hand answers until the first right stone stands. */
  guided: boolean;
  /** The first tap is a mistake on purpose: the player sees the dark, then moves the stone to `first`. */
  trap?: { cell: number; shown: LessonText; fix: LessonText };
  /** Said after the first right stone. */
  next: LessonText;
  /** Said from the second right stone on (else `next` stays). */
  more?: LessonText;
}

export const LESSON_SCRIPTS: LessonScript[] = [
  { start: 'lesson1Start', first: 0, guided: false, next: 'lesson1Next' },
  { start: 'lesson2Start', first: 1, guided: true, next: 'lesson2Next', more: 'lesson2More' },
  { start: 'lesson3Start', first: 2, guided: true, trap: { cell: 0, shown: 'lesson3Dark', fix: 'lesson3Move' }, next: 'lesson3Next' },
  { start: 'lesson4Start', first: 0, guided: true, next: 'lesson4Next' },
  { start: 'lesson5Start', first: 1, guided: true, next: 'lesson5Next' },
];

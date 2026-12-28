# Beat the Dark – game brief (v1)

Working title **Beat the Dark** (k potvrzení, see LOG). Repository name stays `knot-grid`. The rule family was called "Torchlight" in the design phase; that name is never used in the game (existing game series).

## Rule
Each board is a temple floor of n×n tiles split into n zones. Torches on the edge shine straight in.
1. Put exactly one seal in every zone.
2. Seals never touch, not even diagonally.
3. A seal stops the light. Every floor tile that is not a seal must be lit.
4. A torch with a number lights exactly that many tiles before a seal stops it.

Elements added during the campaign, each introduced alone on a small board with a wordless intro card:
| Level | Element | Rule |
|---|---|---|
| 6 | counting torch | number = tiles lit before a seal stops the beam (never shown for a beam that crosses the whole board) |
| 12 | mirror | turns the beam 90° |
| 31 | pillar | stops the beam, needs no light, holds no seal |
| 51 | prism | splits the beam to both sides |
| 71 | altar | floor tile that holds no seal and needs light from two beams |

Every shipped level has exactly one solution reachable by deduction (unit test). The view shows the consequence of every move at once: beams shorten, tiles behind a seal fall into darkness, broken rules turn red.

## Onboarding (five tiny lessons, since 28. 12. 2026)
Two rounds with real people failed on words ("seal", "zone") and on the light rule arriving all at once. The player now reads "stone" and "color", and each lesson shows one thing on a tiny drawn board (`LESSON_BOARDS` in `campaign.ts`, script in `lessons.ts`):
1. 3×3, three colors: one stone on each color. A tap elsewhere on a color moves its stone.
2. 4×4: stones never touch. The first stone goes under the hand, crosses appear on every tile it closes; from then on each next color has exactly one free tile left.
3. 3×3, two colors, three torches: the hand asks for a stone right by the torch. The light stops, two tiles go dark, the line says why that is wrong, the hand moves the stone to the end of the row.
4. 3×3, one tile no torch reaches: cover it with a stone.
5. 3×3, torches on both sides: here a stone may stand in the middle.

The stone can also be dragged along its color. The rest of the first chamber stays bare too: board, Undo, Rules, Hint; crosses, coins, flames and relics start in the second chamber.

On screen in a lesson: one sentence, the board, the hand, the progress dots. No tools, coins, flames or side panels. The stone lesson 3 asks for on purpose is shown calmly, without alarm colors or sound: the player did what the hand said. A wrong stone of the player's own stays 2.3 s so the player sees what it does, then goes back by itself; nothing is ever lost. After 6 s without a tap the hand shows the next tile and the line says why. Lessons run into each other; the last one ends with the three rules as wrong/right pictures.

Level 6 is a 4×4 with everything together, 5×5 from level 7, numbers from level 8.

## Help in every level
- One line above the board: the goal, what went wrong ("This stone leaves a tile dark"), or the reason behind a hint.
- Tiles next to a stone of another color are crossed out by the game. A tap on one shakes and says "The stones would touch here"; it costs nothing. So two stones never touch and a color never holds two.
- A dark tile keeps a trace of its color and shows a crossed-out flame.
- A hint does not play for the player: it points the hand and says why (last free tile, no light can reach it, a number, anywhere else would leave the dark). `explain.ts` finds the easiest true reason; a unit test walks every level and daily puzzle with it. Every reason is proven for each other tile of the color before it is said (test over 402 boards, also in random order). Advice is paid for once per board and target tile, so the same advice again is free whatever else changed: other stones, a refused tap, a reload or a restart; all hints in the first chamber are free.
- The Rules button and the desktop panel show the three rules as wrong/right pictures plus the elements of the board.

## Free answers
After the lessons and level 6, at most 30 % of a level's seals (⌊0.3·n⌋) may be given away without deduction: seals on tiles no torch reaches on the empty board plus seals a reach number pins directly. The generator rejects anything above (`maxGiven`), a unit test checks every level and pooled treasure.

## Flames (reward deduction, not trial)
Flames are the score of a solve. Every wrong seal (one that is not in the solution) costs one flame, once per placement: as soon as it visibly breaks a rule (a *shadow*: a numbered torch starved, a dark tile that can no longer take a seal) or, if the board never showed it, when it leaves the board (tap, mark, undo or a hint removing it). Flames go down to 0, so trial and error always costs. A hint caps the result at 2. 3 flames = gold edition. Shown to the player in one line: "Flames are your score. Each wrong stone puts one out, but you can never lose." No lives, no blocking. The first chamber hides the flames, so its rules do not mention them.

## Campaign
12 chambers × 10 levels (120, phone and desktop, max 7×7) + Grand Vault 12 × 8×8 (desktop/large screens only, opens after 4 chambers). Curve from `src/game/logic/campaign.ts`: five lessons (3×3 and one 4×4), a 4×4 with everything at level 6, 5×5 from level 7, the first trial deduction at level 9, then mixes of elements with rising trial-deduction depth (tier2 up to 9). Completing a chamber gives its relic, 50 coins and a hint; the next chamber starts with one tap (midgame ad only here, Full Launch).

## Daily treasure
Unlocks after the first chamber (home shows "Opens after the Antechamber"). One puzzle per UTC date and player stage, using only elements the player has met in solved levels: stage 0 (numbers only) a 6×6 with tier2 1–2, stage 1 (mirrors known) a light 7×7 (tier2 1–2), stage 2 (pillars known) the full 7×7 (tier2 1–4) rotating through six element recipes. Puzzles come from pre-generated pools (`src/content/daily.json`, 9 pools × 30) and the date picks pool, puzzle and one of 8 rotations/reflections; an element first seen in a treasure would get its intro card. Streak of consecutive UTC days; streak relics at 3, 7, 14, 30 days. Shown on the home screen and on every win screen. Result can be copied as text (date, flames, time, streak), no links.

## Economy (one currency)
Coins: 10 for a first solve + 5 per flame gained (best result counts); chamber +50; daily 30 + 10 per flame. Hints: start with 3, +1 per chamber, buy for 60 coins, one free after 2 minutes on a level for a player who cannot afford it, or a rewarded video (Full Launch only, always optional, a same-size "Not now" button). A hint points at a wrong seal or at the next deducible one and says why; the player makes the move.

## Screens
Home (logo, temple door with a lit board, Continue, Treasure of the day, Chambers, Relics, coins, settings), Play (coach line, stones and dark-tile counters, board, flames, coins, Undo / Cross / Rules / Hint; desktop side panels with rules, chamber progress, tools, keyboard help, chamber relic), Chambers list + level grid, Relic album, Settings (sound, reduce motion, language auto/EN/CS, restart, home), Solved (doors open, flames, coins fly, relic reveal on chamber end, daily strip), Out-of-hints sheet, New-element intro.

A brand-new player lands directly in level 1 (no title screen); everyone else on Home.

## Controls
Tap = stone (a tap on another tile of the color moves it; a cross while the Cross tool is on); long-press or right-click = cross. Desktop keyboard: arrows move, Space/Enter/S seal, X/M mark, Z/U/Backspace undo, H hint. Esc closes a sheet.

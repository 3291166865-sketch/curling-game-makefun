# Hammer & House — a curling duel

Entry for the make.fun bounty **Make the best curling game**
(`best-curling-game-20261228-2125`).

[![make.fun bounty](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/3291166865-sketch/curling-game-makefun/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/3291166865-sketch/curling-game-makefun/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125)

Entry for the make.fun bounty: https://make.fun/bounty/best-curling-game-20261228-2125

You are the ruby skip. Across the sheet is **Glacier**, a sapphire AI
skip that plans every delivery — draws, guards, freezes, hit-and-rolls
and peels — by simulating each candidate shot on a cloned sheet and
scoring the position it leaves. Difficulty changes the steadiness of
Glacier's hand, not its brain.

## The game

- **Full match structure** — 2, 4 or 8 ends (extra end if tied), eight
  stones per team per end, non-hammer team throws first, closest-stone
  scoring, hammer passes to the team that did not score and stays put
  on a blank end.
- **Real shot physics** — friction, handle-driven curl that bends late
  as the stone slows, and equal-mass elastic collisions for takeouts,
  raises and hit-and-rolls.
- **Sweeping matters** — hold to sweep and the stone runs farther and
  straighter along a polished brush trail; back-brush (B) brakes it.
  Glacier sweeps its own draws.
- **Rules that bite** — hog-line violations are removed, and guards are
  protected early by the free-guard-zone rule: move one in the first
  four deliveries and it is restored while your shooter is taken out.
- **Readable ice** — top-down sheet with house, guards and both teams'
  stones, a live scoreboard (end, hammer, counting stones, stones
  left), a magnified house-cam inset, and a dotted aim preview that is
  the true simulated curl, not a decoration.
- **Synthesised sound** — sliding rumble, granite clack, broom swish
  and crowd swells, all WebAudio; no audio files, no network requests.

## Controls

| Input | Action |
| --- | --- |
| Mouse move / arrow keys | Aim (line) |
| Mouse wheel / Q · E | Handle (in-turn / out-turn spin) |
| Hold mouse or Space, release | Charge weight and deliver |
| Hold mouse or Space while sliding | Sweep (farther, straighter) |
| B (hold) | Back-brush brake |
| Z · X · C | Call a draw, guard, or takeout preset |
| F (hold) | Fast-forward the running stone |
| 1 · 2 · 3 / 4 · 5 · 6 | Menu: difficulty / match length |
| P · R · M | Pause · restart · mute |

Touch works too: drag to aim, press and release to throw, hold to sweep.

## Running it

The game is plain static files with no build step and no dependencies.
Serve the `game/` folder with any static HTTP server and open
`game/index.html` in desktop Chrome; it plays fully offline.

`main.ts` at the repository root hands the entry in: it copies `game/`
and `screenshots/` to `/output` (or `$MAKEFUN_OUTPUT_DIR` outside the
grader) and writes `/output/dossier.json` with `buildDossier` from
`vendor/makefun-game.ts`.

## Layout

- `game/index.html` — page shell
- `game/src/physics.js` — sheet geometry, friction/curl/collision
  integrator, scoring, guard detection
- `game/src/ai.js` — Glacier's shot menu, position evaluation and
  difficulty-scaled execution error
- `game/src/render.js` — pebbled ice, stones, brooms, brush trail,
  scoreboard, control deck, house cam
- `game/src/audio.js` — WebAudio-synthesised sound board
- `game/src/main.js` — match state machine, input, shot presets,
  screenshot scenes (`?shot=cover|play|score|menu&seed=1`)
- `screenshots/` — real renders of the game above

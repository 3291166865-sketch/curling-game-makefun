// main.js — Hammer & House: a complete curling match against Glacier.
//
// Match flow: menu (difficulty + length) -> alternating deliveries,
// eight stones per team per end, non-hammer team throwing first ->
// end scoring by the closest-stone rule -> hammer passes to the team
// that did not score (and stays put on a blank) -> next end, with an
// extra end if the match is tied.
//
// The player's delivery has three parts, as it does on real ice:
//   line  — mouse position (or arrow keys) sets the aim point;
//   handle — Q/E or the mouse wheel sets in-turn / out-turn spin, and
//            the dotted preview bends with the curl it will produce;
//   weight — hold mouse or Space to charge the power meter, release
//            to deliver. Z / X / C call a draw, guard or takeout preset.
//
// While a stone runs, holding mouse or Space sweeps: the brooms polish
// the ice ahead of it, friction drops, and the stone runs farther and
// straighter. Holding B back-brushes to brake. F fast-forwards a stone
// that is clearly made. Glacier plans with ai.js and sweeps its draws.

import { SHEET, TEAMS, makeStone, step, simulate, scoreEnd, isGuard, inHouse, distToButton, weightFor, speedOf } from './physics.js';
import { chooseShot } from './ai.js';
import { draw, STAGE, toWorld, toPx } from './render.js';
import { SoundBoard } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const sound = new SoundBoard();

const params = new URLSearchParams(location.search);
const seedBase = Number(params.get('seed') || 1);
let seed = seedBase * 2654435761 >>> 0;
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

const state = {
  phase: 'menu',           // menu | aim | charge | slide | aiThink | endScore | gameOver
  paused: false,
  time: 0,
  stones: [],
  activeStone: null,       // stone currently being delivered / sliding
  turn: 'player',
  hammer: 'ai',
  end: 1,
  totalEnds: 4,
  score: { player: 0, ai: 0 },
  stonesLeft: { player: 8, ai: 8 },
  thrownThisEnd: 0,
  difficulty: 'club',
  aim: { angle: 0, power: 5.9, spin: 1, targetX: SHEET.teeX, targetY: -0.62 },
  previewPath: [],
  previewDirty: true,
  message: 'Welcome to Hammer & House',
  subMessage: 'Choose Glacier\u2019s hand and the match length, then step onto the ice.',
  controlsHint: 'Mouse aim · hold & release to throw · wheel/Q/E handle · hold to sweep · B brake · F fast · P pause · M mute',
  overlayTitle: '',
  overlayLines: [],
  sweepEffort: 0,
  brakeEffort: 0,
  brushTrail: [],
  particles: [],
  aiPlan: null,
  aiTimer: 0,
  chargeDir: 1,
  lastShotLabel: '',
  shotFreeze: false,
};

const input = { mouseDown: false, space: false, brake: false, fast: false, mouseX: 0, mouseY: 0 };
let preShotGuards = [];    // opponent guards snapshot, for the FGZ rule
let trailTimer = 0;

// ---------------------------------------------------------------- setup

function setMessage(message, sub = '') {
  state.message = message;
  state.subMessage = sub;
  if (statusEl) statusEl.textContent = `${message}. ${sub}`;
}

function resetMatch() {
  state.score = { player: 0, ai: 0 };
  state.end = 1;
  state.hammer = 'ai'; // Glacier starts with hammer; the player throws first.
  startEnd();
}

function startEnd() {
  state.stones = [];
  state.stonesLeft = { player: 8, ai: 8 };
  state.thrownThisEnd = 0;
  state.brushTrail = [];
  state.particles = [];
  state.turn = state.hammer === 'player' ? 'ai' : 'player';
  beginTurn();
  const who = state.turn === 'player' ? 'You throw first' : 'Glacier throws first';
  setMessage(
    `End ${state.end} — ${who}`,
    `${TEAMS[state.hammer].name} holds the hammer (last stone). ` +
    (state.turn === 'player'
      ? 'Call your shot: Z draw, X guard, C takeout — or aim freehand.'
      : 'Glacier is reading the ice\u2026'));
}

function beginTurn() {
  const stone = makeStone(state.turn);
  stone.angle = state.turn === 'player' ? state.aim.spin * 0.6 : -0.5;
  state.stones.push(stone);
  state.activeStone = stone;
  state.sweepEffort = 0;
  state.brakeEffort = 0;
  if (state.turn === 'ai') {
    state.phase = 'aiThink';
    state.aiTimer = 1.15;
    state.aiPlan = null;
  } else {
    state.phase = 'aim';
    state.previewDirty = true;
  }
}

// ------------------------------------------------------------- delivery

function deliver(angle, power, spin, label) {
  const stone = state.activeStone;
  stone.vx = Math.cos(angle) * power;
  stone.vy = Math.sin(angle) * power;
  stone.spin = spin;
  stone.delivered = true;
  stone.touched = false;
  stone.crossedHog = false;
  stone.trail = [{ x: stone.x, y: stone.y }];
  state.stonesLeft[stone.team]--;
  state.thrownThisEnd++;
  state.lastShotLabel = label || '';
  // Snapshot the opponent's guards: early in the end the free-guard-zone
  // rule protects them from being moved or removed.
  preShotGuards = state.stones
    .filter(s => s.team !== stone.team && isGuard(s))
    .map(s => ({ id: s.id, x: s.x, y: s.y }));
  state.phase = 'slide';
  sound.wake(); sound.release();
  if (stone.team === 'ai') {
    setMessage(`Glacier plays: ${label}`, 'Hold nothing — watch the curl. Your sweepers only work your stones.');
  } else {
    setMessage('Stone away — sweep!', 'Hold mouse or Space to sweep it farther and straighter. Hold B to brake.');
  }
}

function settleShot() {
  const stone = state.activeStone;
  let note = '';

  // Hog-line violation: a delivered stone that never crossed the hog
  // line and touched nothing is removed.
  if (stone.inPlay && !stone.crossedHog && !stone.touched) {
    stone.inPlay = false;
    note = 'Hog-line violation — the stone never crossed and is removed.';
    sound.hog();
  }

  // Free-guard-zone rule: during the first four deliveries, an
  // opponent's guard may not be moved or removed. If it was, the guard
  // is restored and the delivered stone is taken out of play.
  if (state.thrownThisEnd <= 4 && stone.inPlay) {
    for (const snap of preShotGuards) {
      const guard = state.stones.find(s => s.id === snap.id);
      if (!guard) continue;
      const moved = !guard.inPlay || Math.hypot(guard.x - snap.x, guard.y - snap.y) > 0.06;
      if (moved) {
        guard.inPlay = true; guard.x = snap.x; guard.y = snap.y;
        guard.vx = 0; guard.vy = 0;
        stone.inPlay = false;
        note = 'Free-guard-zone rule: the guard is restored and the shooter is removed.';
        sound.hog();
        break;
      }
    }
  }

  const live = scoreEnd(state.stones);
  const liveText = live.scorer
    ? `${TEAMS[live.scorer].name} counting ${live.points}.`
    : 'The house is blank.';

  if (state.stonesLeft.player === 0 && state.stonesLeft.ai === 0) {
    finishEnd(note);
    return;
  }

  state.turn = state.turn === 'player' ? 'ai' : 'player';
  const stonesNote = `Stones left — you ${state.stonesLeft.player}, Glacier ${state.stonesLeft.ai}.`;
  beginTurn();
  if (state.turn === 'player') {
    setMessage(note || 'Your stone', `${liveText} ${stonesNote} Z draw · X guard · C takeout.`);
  } else {
    setMessage(note || 'Glacier to play', `${liveText} ${stonesNote} Glacier is reading the ice\u2026`);
  }
}

function finishEnd(note = '') {
  const result = scoreEnd(state.stones);
  if (result.scorer) {
    state.score[result.scorer] += result.points;
    if (result.scorer === 'player') sound.score(result.points);
    else sound.cheer(result.points >= 3);
    // Scoring team hands the hammer over.
    state.hammer = result.scorer === 'player' ? 'ai' : 'player';
  }
  // Blank end: hammer stays where it is.

  const tied = state.score.player === state.score.ai;
  const matchDone = state.end >= state.totalEnds && !tied;

  if (matchDone) {
    state.phase = 'gameOver';
    const won = state.score.player > state.score.ai;
    state.overlayTitle = won ? 'YOU TAKE THE MATCH' : 'GLACIER TAKES IT';
    state.overlayLines = [
      `Final score — You ${state.score.player} · ${state.score.ai} Glacier`,
      won ? 'The hammer was in good hands. The clubhouse applauds.'
          : 'Glacier\u2019s hand was steady. Run it back?',
    ];
    setMessage(state.overlayTitle, state.overlayLines[0]);
    if (won) sound.win();
    return;
  }

  if (state.end >= state.totalEnds && tied) {
    state.totalEnds++; // extra end decides it
    state.overlayTitle = 'TIED — EXTRA END';
  } else {
    state.overlayTitle = result.scorer
      ? `${TEAMS[result.scorer].name} SCORES ${result.points}`
      : 'BLANK END';
  }
  state.phase = 'endScore';
  state.overlayLines = [
    note || (result.scorer
      ? `${result.points} point${result.points > 1 ? 's' : ''} on the board. Hammer passes to ${TEAMS[state.hammer].name}.`
      : `Nobody scores. ${TEAMS[state.hammer].name} keeps the hammer.`),
    `Match score — You ${state.score.player} · ${state.score.ai} Glacier`,
    `End ${state.end} of ${state.totalEnds} complete.`,
  ];
  setMessage(state.overlayTitle, state.overlayLines[0]);
}

function nextEnd() {
  state.end++;
  startEnd();
}

// ------------------------------------------------------------ shot calls

function callPreset(kind) {
  const aim = state.aim;
  if (kind === 'draw') {
    aim.spin = aim.spin === 0 ? 1 : Math.sign(aim.spin) * Math.max(0.8, Math.abs(aim.spin));
    aim.targetX = SHEET.teeX;
    aim.targetY = -aim.spin * 0.62;
    aim.power = weightFor(SHEET.teeX - SHEET.hackX) * 1.005;
    setMessage('Draw called', 'Weight to the button. Sweep late to hold the line, brake with B if it is heavy.');
  } else if (kind === 'guard') {
    aim.targetX = SHEET.teeX - 3.4;
    aim.targetY = -aim.spin * 0.45;
    aim.power = weightFor(SHEET.teeX - 3.4 - SHEET.hackX) * 1.01;
    setMessage('Guard called', 'Short weight in front of the house. Early guards are protected by the free-guard-zone rule.');
  } else if (kind === 'takeout') {
    const foes = state.stones
      .filter(s => s.inPlay && s.delivered && s.team === 'ai')
      .sort((a, b) => distToButton(a) - distToButton(b));
    const target = foes.find(s => inHouse(s) || isGuard(s)) || foes[0];
    if (!target) {
      setMessage('No takeout on', 'Glacier has nothing in play worth hitting. Draw or guard instead.');
      return;
    }
    aim.spin = Math.sign(aim.spin || 1) * 0.5;
    aim.targetX = target.x + 2.5;
    aim.targetY = target.y - aim.spin * 0.22;
    aim.power = Math.min(SHEET.maxPower, weightFor(target.x - SHEET.hackX) + 2.6);
    setMessage('Takeout called', 'Firm weight through the stone. A little handle keeps the shooter in play for the roll.');
  }
  syncAngleFromTarget();
  state.previewDirty = true;
}

function syncAngleFromTarget() {
  const a = Math.atan2(state.aim.targetY, state.aim.targetX - SHEET.hackX);
  state.aim.angle = Math.max(-0.17, Math.min(0.17, a));
}

function refreshPreview() {
  if (!state.previewDirty || state.turn !== 'player') return;
  state.previewDirty = false;
  const { angle, power, spin } = state.aim;
  const { path } = simulate(state.stones, state.activeStone,
    Math.cos(angle) * power, Math.sin(angle) * power, spin);
  state.previewPath = path;
  if (state.activeStone) state.activeStone.angle = spin * 0.6;
}

// ---------------------------------------------------------------- update

function spawnChips(a, b, impact) {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const p = toPx(mx, my);
  const n = Math.min(26, 6 + impact * 5 | 0);
  for (let i = 0; i < n; i++) {
    const ang = rng() * Math.PI * 2, sp = 30 + rng() * 130 * Math.min(1, impact / 3);
    state.particles.push({
      x: p.x, y: p.y,
      vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 40,
      r: 1 + rng() * 2.6, age: 0, life: 0.45 + rng() * 0.5,
    });
  }
}

function update(dt) {
  if (state.paused || state.shotFreeze) return;
  state.time += dt;

  // Age the swept trail and particles whatever the phase.
  for (const t of state.brushTrail) t.age += dt;
  state.brushTrail = state.brushTrail.filter(t => t.age < 7);
  for (const p of state.particles) {
    p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt;
  }
  state.particles = state.particles.filter(p => p.age < p.life);

  if (state.phase === 'charge') {
    state.aim.power += state.chargeDir * dt * 4.6;
    if (state.aim.power >= SHEET.maxPower) { state.aim.power = SHEET.maxPower; state.chargeDir = -1; }
    if (state.aim.power <= 2.4) { state.aim.power = 2.4; state.chargeDir = 1; }
    state.previewDirty = true;
  }

  if (state.phase === 'aiThink') {
    state.aiTimer -= dt;
    if (state.aiTimer <= 0 && !state.aiPlan) {
      state.aiPlan = chooseShot(state.stones, state.activeStone, {
        stonesLeft: state.stonesLeft, hammer: state.hammer,
        end: state.end, totalEnds: state.totalEnds, score: state.score,
      }, state.difficulty, rng);
      const plan = state.aiPlan;
      state.aiPlan = null;
      deliver(plan.angle, plan.power, plan.spin, plan.label);
      state.aiSweep = plan.sweep;
    }
  }

  if (state.phase === 'slide') {
    const stone = state.activeStone;
    // Sweeping effort eases in and out like real brooms finding rhythm.
    let wantSweep = 0, wantBrake = 0;
    if (stone.team === 'player') {
      wantSweep = (input.mouseDown || input.space) ? 1 : 0;
      wantBrake = input.brake ? 1 : 0;
    } else {
      // Glacier sweeps its draws, harder as the stone slows near the house.
      const sp = speedOf(stone);
      wantSweep = (state.aiSweep || 0) * (sp < 3.2 ? 1 : 0.45);
    }
    const ease = Math.min(1, dt * 7);
    state.sweepEffort += (wantSweep - state.sweepEffort) * ease;
    state.brakeEffort += (wantBrake - state.brakeEffort) * ease;

    const speedFactor = input.fast ? 2.3 : 1;
    const steps = Math.max(1, Math.round(dt * speedFactor / (1 / 240)));
    const h = dt * speedFactor / steps;
    let moving = true;
    for (let i = 0; i < steps && moving; i++) {
      moving = step(state.stones, h, {
        sweep: state.sweepEffort,
        brake: state.brakeEffort,
        sweepStone: stone,
        onCollide: (a, b, impact) => {
          sound.clack(impact);
          spawnChips(a, b, impact);
          if (impact > 3.4) sound.cheer(false);
        },
      });
    }

    // Trails: the stone's own path and the polished brush streak.
    trailTimer -= dt;
    if (trailTimer <= 0 && speedOf(stone) > 0.2) {
      trailTimer = 0.045;
      stone.trail.push({ x: stone.x, y: stone.y });
      if (stone.trail.length > 90) stone.trail.shift();
      if (state.sweepEffort > 0.25) {
        const sp = speedOf(stone);
        state.brushTrail.push({
          x: stone.x + (stone.vx / sp) * 0.55,
          y: stone.y + (stone.vy / sp) * 0.55,
          ang: Math.atan2(stone.vy, stone.vx),
          age: 0, strength: state.sweepEffort,
        });
        if (state.brushTrail.length > 300) state.brushTrail.shift();
      }
    }

    sound.setSlide(speedOf(stone), state.sweepEffort);
    if (!moving) {
      sound.setSlide(0, 0);
      state.sweepEffort = 0; state.brakeEffort = 0;
      settleShot();
    }
  } else {
    sound.setSlide(0, 0);
  }

  refreshPreview();
}

// ----------------------------------------------------------------- input

function stagePoint(evt) {
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / STAGE.w, rect.height / STAGE.h);
  const ox = (rect.width - STAGE.w * scale) / 2;
  const oy = (rect.height - STAGE.h * scale) / 2;
  return {
    x: (evt.clientX - rect.left - ox) / scale,
    y: (evt.clientY - rect.top - oy) / scale,
  };
}

function aimAt(px, py) {
  if (state.phase !== 'aim' && state.phase !== 'charge') return;
  const w = toWorld(px, py);
  state.aim.targetX = Math.max(SHEET.hackX + 2, Math.min(24, w.x));
  state.aim.targetY = Math.max(-3.2, Math.min(3.2, w.y));
  syncAngleFromTarget();
  state.previewDirty = true;
}

canvas.addEventListener('mousemove', (e) => {
  const p = stagePoint(e);
  input.mouseX = p.x; input.mouseY = p.y;
  aimAt(p.x, p.y);
});

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (state.phase !== 'aim' && state.phase !== 'charge') return;
  state.aim.spin = Math.max(-2, Math.min(2,
    state.aim.spin + (e.deltaY < 0 ? 0.2 : -0.2)));
  state.previewDirty = true;
}, { passive: false });

function press() {
  sound.wake();
  if (state.phase === 'menu') { sound.click(); resetMatch(); return; }
  if (state.phase === 'endScore') { sound.click(); nextEnd(); return; }
  if (state.phase === 'gameOver') { sound.click(); state.phase = 'menu'; return; }
  if (state.phase === 'aim' && state.turn === 'player') {
    state.phase = 'charge';
    state.chargeDir = 1;
    if (state.aim.power < 2.4) state.aim.power = 2.4;
  }
}

function release() {
  if (state.phase === 'charge' && state.turn === 'player') {
    const { angle, power, spin } = state.aim;
    deliver(angle, power, spin, 'your call');
  }
}

canvas.addEventListener('mousedown', (e) => {
  input.mouseDown = true;
  const p = stagePoint(e); aimAt(p.x, p.y);
  press();
});
window.addEventListener('mouseup', () => { input.mouseDown = false; release(); });
canvas.addEventListener('touchstart', (e) => {
  e.preventDefault();
  input.mouseDown = true;
  const p = stagePoint(e.touches[0]); aimAt(p.x, p.y);
  press();
}, { passive: false });
canvas.addEventListener('touchmove', (e) => {
  e.preventDefault();
  const p = stagePoint(e.touches[0]); aimAt(p.x, p.y);
}, { passive: false });
canvas.addEventListener('touchend', (e) => {
  e.preventDefault();
  input.mouseDown = false; release();
}, { passive: false });

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
  sound.wake();

  if (k === 'm') { sound.setMuted(!sound.muted); return; }
  if (k === 'p' && state.phase !== 'menu') { state.paused = !state.paused; return; }
  if (k === 'r') { state.paused = false; state.phase = 'menu'; return; }
  if (state.paused) return;

  if (state.phase === 'menu') {
    if (k === '1') state.difficulty = 'rookie';
    if (k === '2') state.difficulty = 'club';
    if (k === '3') state.difficulty = 'olympic';
    if (k === '4') state.totalEnds = 2;
    if (k === '5') state.totalEnds = 4;
    if (k === '6') state.totalEnds = 8;
    if (k === 'enter' || k === ' ') resetMatch();
    return;
  }
  if (state.phase === 'endScore' && k === 'enter') { nextEnd(); return; }
  if (state.phase === 'gameOver' && k === 'enter') { state.phase = 'menu'; return; }

  if (k === ' ') { input.space = true; if (state.phase === 'aim') press(); }
  if (k === 'b' || k === 'shift') input.brake = true;
  if (k === 'f') input.fast = true;

  if (state.phase === 'aim' && state.turn === 'player') {
    const aim = state.aim;
    if (k === 'arrowleft' || k === 'a') aim.targetY -= 0.12;
    if (k === 'arrowright' || k === 'd') aim.targetY += 0.12;
    if (k === 'arrowup' || k === 'w') aim.power = Math.min(SHEET.maxPower, aim.power + 0.15);
    if (k === 'arrowdown' || k === 's') aim.power = Math.max(2.4, aim.power - 0.15);
    if (k === 'q') aim.spin = Math.max(-2, aim.spin - 0.2);
    if (k === 'e') aim.spin = Math.min(2, aim.spin + 0.2);
    if (k === 'z') callPreset('draw');
    if (k === 'x') callPreset('guard');
    if (k === 'c') callPreset('takeout');
    if (k === 'enter') deliver(aim.angle, aim.power, aim.spin, 'your call');
    aim.targetY = Math.max(-3.2, Math.min(3.2, aim.targetY));
    syncAngleFromTarget();
    state.previewDirty = true;
  }
});

window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (k === ' ') { input.space = false; release(); }
  if (k === 'b' || k === 'shift') input.brake = false;
  if (k === 'f') input.fast = false;
});

// ------------------------------------------------------- screenshot scenes
// ?shot=cover|play|score|menu&seed=N builds a deterministic mid-match
// sheet and freezes it, so screenshots are real renders of this code.

function placeStone(team, x, y, angle = 0.4) {
  const s = makeStone(team);
  s.x = x; s.y = y; s.delivered = true; s.crossedHog = true; s.angle = angle;
  state.stones.push(s);
  return s;
}

function layBrushTrail(x0, y0, x1, y1, n = 26) {
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    state.brushTrail.push({
      x: x0 + (x1 - x0) * t,
      y: y0 + (y1 - y0) * t + Math.sin(t * 9) * 0.05,
      ang: Math.atan2(y1 - y0, x1 - x0),
      age: (1 - t) * 2.6, strength: 0.95,
    });
  }
}

function setupShot(kind) {
  state.shotFreeze = true;
  state.time = 12.4;
  state.end = 3; state.totalEnds = 4;
  state.score = { player: 4, ai: 3 };
  state.hammer = 'player';

  if (kind === 'menu') {
    state.phase = 'menu';
    state.end = 1; state.score = { player: 0, ai: 0 }; state.hammer = 'ai';
    state.stonesLeft = { player: 8, ai: 8 };
    placeStone('player', SHEET.teeX - 0.4, 0.35, 0.7);
    placeStone('ai', SHEET.teeX + 0.55, -0.5, -0.4);
    placeStone('player', SHEET.teeX - 3.3, 0.1, 1.1);
    placeStone('ai', SHEET.teeX - 1.1, 0.95, 0.2);
    layBrushTrail(11, -0.7, 18.6, 0.15);
    setMessage('Welcome to Hammer & House', 'Choose Glacier\u2019s hand and the match length, then step onto the ice.');
    return;
  }

  // A lived-in sheet: guards up, stones in the house for both teams.
  placeStone('player', SHEET.teeX - 3.35, 0.62, 0.9);            // centre guard
  placeStone('ai', SHEET.teeX - 2.6, -1.35, -0.6);               // corner guard
  placeStone('ai', SHEET.teeX - 0.28, -0.42, 0.3);               // shot stone
  placeStone('player', SHEET.teeX + 0.75, 0.75, 1.4);
  placeStone('player', SHEET.teeX - 1.35, 1.25, -0.2);
  placeStone('ai', SHEET.teeX + 1.25, -0.95, 0.8);
  placeStone('ai', SHEET.teeX - 4.6, 1.5, 0.1);

  if (kind === 'score') {
    placeStone('player', SHEET.teeX - 0.12, 0.18, 0.55);         // counting pair
    placeStone('player', SHEET.teeX + 0.3, -0.18, 1.0);
    state.stonesLeft = { player: 0, ai: 0 };
    state.turn = 'ai';
    state.phase = 'endScore';
    state.score = { player: 6, ai: 3 };
    state.hammer = 'ai';
    state.overlayTitle = 'YOU SCORE 2';
    state.overlayLines = [
      '2 points on the board. Hammer passes to GLACIER AI.',
      'Match score — You 6 · 3 Glacier',
      'End 3 of 4 complete.',
    ];
    layBrushTrail(9.5, 0.9, 19.4, 0.1, 34);
    setMessage('YOU SCORE 2', 'Counting stones are ringed in gold. Hammer passes to Glacier for the final end.');
    return;
  }

  if (kind === 'play') {
    // Mid-delivery: your stone running, brooms down, trail polished.
    const runner = placeStone('player', 14.6, -0.55, 0.8);
    runner.vx = 3.4; runner.vy = 0.22; runner.spin = 1;
    runner.trail = [];
    for (let i = 0; i < 22; i++) {
      runner.trail.push({ x: 8.6 + i * 0.28, y: -1.05 + i * 0.024 });
    }
    state.activeStone = runner;
    state.turn = 'player';
    state.phase = 'slide';
    state.sweepEffort = 1;
    state.stonesLeft = { player: 3, ai: 4 };
    state.aim.power = 6.1; state.aim.spin = 1;
    layBrushTrail(9.2, -0.95, 15.3, -0.42, 36);
    // A few ice chips in the air from an earlier kiss.
    for (let i = 0; i < 18; i++) {
      const p = toPx(17.4 + rng() * 0.8, -0.5 + rng() * 0.7);
      state.particles.push({ x: p.x, y: p.y, vx: 0, vy: 0, r: 1 + rng() * 2.4, age: 0.1, life: 1 });
    }
    setMessage('Stone away — sweep!', 'Brooms down: the polished trail runs farther and straighter. Hold B to brake, F to fast-forward.');
    return;
  }

  // cover: aiming at a draw, preview bending around the guard.
  const shooter = makeStone('player');
  state.stones.push(shooter);
  state.activeStone = shooter;
  state.turn = 'player';
  state.phase = 'aim';
  state.stonesLeft = { player: 3, ai: 3 };
  state.aim.spin = 1.6;
  state.aim.power = 5.8;
  state.aim.targetX = SHEET.teeX;
  state.aim.targetY = -0.8;
  syncAngleFromTarget();
  state.previewDirty = true;
  refreshPreview();
  layBrushTrail(10.5, 0.85, 17.8, 0.35, 30);
  setMessage('Your stone — draw around the guard',
    'The dotted line is the true curl. Hold mouse or Space to charge weight, release to deliver; sweep it home.');
}

// ------------------------------------------------------------------ loop

function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
}
window.addEventListener('resize', resize);
resize();

const shotKind = params.get('shot');
if (shotKind) setupShot(shotKind);
else setMessage('Welcome to Hammer & House', 'Choose Glacier\u2019s hand and the match length, then step onto the ice.');

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt);
  const scale = Math.min(canvas.width / STAGE.w, canvas.height / STAGE.h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#070d16';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale,
    (canvas.width - STAGE.w * scale) / 2, (canvas.height - STAGE.h * scale) / 2);
  draw(ctx, state);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Exposed for debugging and screenshot tooling; harmless in play.
window.__hammerAndHouse = state;

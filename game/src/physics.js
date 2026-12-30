// physics.js — the sheet, the stones, and how they slide.
//
// The sheet is compressed compared with a real 45 m curling sheet so the
// whole playing surface fits one screen, but the proportions that decide a
// shot are kept honest: a 12-foot house, a stone that is small next to it,
// a hog line the stone must cross, a back line it must not cross, and side
// lines that kill a stone that drifts into the boards.
//
// Units are "sheet metres". +x runs from the hack (left) to the house
// (right); y is sideways, 0 on the centre line. A stone is a disc with a
// velocity and a spin (handle). Three effects shape every delivery:
//
//   * friction — a constant deceleration, so stopping distance grows with
//     the square of release speed and weight is a skill, not a guess;
//   * curl — a sideways acceleration from the handle that grows as the
//     stone slows, so a draw bends late, exactly when it matters;
//   * collisions — equal-mass elastic impacts with a little energy loss,
//     so a takeout trades speed for direction the way granite does.
//
// Sweeping is modelled where it really acts: on the ice in front of the
// stone. Hard sweeping warms the pebble, friction drops, and the stone
// runs farther and straighter. The arcade "back-brush" brake does the
// opposite. Both are inputs to step(), never hidden state.

export const SHEET = {
  hackX: 1.6,          // where every stone is delivered from
  hogX: 7.2,           // a delivered stone must cross this line in play
  teeX: 20.4,          // centre of the house (the button)
  backX: 22.9,         // fully past this and the stone is out
  sideY: 2.9,          // side lines; touch the boards and the stone dies
  houseR: 1.83,        // 12-foot ring radius
  stoneR: 0.31,
  friction: 0.92,      // sheet-metres / s^2 of deceleration on cold ice
  curlK: 0.052,        // sideways accel at full handle, before slow-down boost
  restitution: 0.94,   // granite is lively but not a billiard ball
  stopSpeed: 0.045,    // below this a stone is at rest
  maxPower: 10.6,      // release speed at a full-power delivery
};

export const TEAMS = {
  player: { id: 'player', name: 'YOU', label: 'Ruby', color: '#e33f4e', dark: '#8f1622', light: '#ff8a94' },
  ai: { id: 'ai', name: 'GLACIER AI', label: 'Sapphire', color: '#2f7fe0', dark: '#174a86', light: '#8fc2ff' },
};

let nextId = 1;

/** A fresh stone at the hack, ready to deliver. */
export function makeStone(team) {
  return {
    id: nextId++,
    team,
    x: SHEET.hackX, y: 0,
    vx: 0, vy: 0,
    spin: 0,            // -2..2 handle; sign picks the curl direction
    angle: 0,           // handle rotation, purely visual
    inPlay: true,
    delivered: false,   // has been thrown this end
    touched: false,     // has struck (or been struck by) another stone
    crossedHog: false,
    trail: [],          // recent positions, for the slide trail
  };
}

export function cloneStone(s) {
  return { ...s, trail: [] };
}

export function speedOf(s) { return Math.hypot(s.vx, s.vy); }
export function distToButton(s) { return Math.hypot(s.x - SHEET.teeX, s.y); }
export function inHouse(s) { return s.inPlay && distToButton(s) <= SHEET.houseR + SHEET.stoneR; }

/**
 * Release speed that stops a stone exactly `distance` ahead on cold,
 * unswept ice. The AI and the shot presets think in these terms; the
 * player feels them through the power meter.
 */
export function weightFor(distance) {
  return Math.sqrt(2 * SHEET.friction * Math.max(0, distance));
}

/**
 * Advance every stone by dt seconds.
 *
 * options.sweep: 0..1 how hard the ice in front of `sweepStone` is being
 *   swept (less friction, less curl). options.brake: 0..1 back-brush
 *   braking (more friction). options.onCollide(a, b, impact) is called
 *   for each fresh impact so the caller can play sound and spray chips.
 *
 * Returns true while anything is still moving.
 */
export function step(stones, dt, options = {}) {
  const { sweep = 0, brake = 0, sweepStone = null, onCollide = null } = options;
  let moving = false;

  for (const s of stones) {
    if (!s.inPlay) continue;
    const sp = speedOf(s);
    if (sp <= 0) continue;
    moving = true;

    const isSwept = sweepStone === s;
    const friction = SHEET.friction * (isSwept ? (1 - 0.22 * sweep) * (1 + 0.7 * brake) : 1);
    const ux = s.vx / sp, uy = s.vy / sp;

    // Curl: perpendicular to travel, stronger as the stone slows. The
    // boost is capped so a dying stone bends instead of orbiting.
    const curlBoost = Math.min(2.1, 0.75 + 2.6 / (sp + 1.4));
    const curl = s.spin * SHEET.curlK * curlBoost * (isSwept ? 1 - 0.55 * sweep : 1);
    // Perpendicular of (ux, uy) is (-uy, ux); positive spin curls toward
    // +y for a stone travelling +x, i.e. an in-turn for a right-hander
    // shown from above. The aim preview uses this same integrator, so
    // what the player sees is what the ice does.
    let ax = -ux * friction + -uy * curl;
    let ay = -uy * friction + ux * curl;

    s.vx += ax * dt;
    s.vy += ay * dt;

    // Friction must never reverse a stone: if the new velocity points
    // back along the old one, the stone has simply stopped.
    if (s.vx * ux + s.vy * uy <= 0 || speedOf(s) < SHEET.stopSpeed) {
      s.vx = 0; s.vy = 0;
    }
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.angle += s.spin * dt * 0.9;

    if (s.x - SHEET.stoneR > SHEET.hogX) s.crossedHog = true;

    // Out of play: into the boards, or fully past the back line.
    if (Math.abs(s.y) > SHEET.sideY + SHEET.stoneR * 0.4 || s.x - SHEET.stoneR > SHEET.backX) {
      s.inPlay = false;
      s.vx = 0; s.vy = 0;
    }
    if (s.x < 0.2) { s.inPlay = false; s.vx = 0; s.vy = 0; }
  }

  // Stone-on-stone: separate overlapping discs, then exchange the normal
  // component of velocity (equal masses), scaled by restitution. The
  // tangential component survives, which is what makes a hit-and-roll
  // roll and a raise raise.
  for (let i = 0; i < stones.length; i++) {
    const a = stones[i];
    if (!a.inPlay) continue;
    for (let j = i + 1; j < stones.length; j++) {
      const b = stones[j];
      if (!b.inPlay) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d2 = dx * dx + dy * dy;
      const min = SHEET.stoneR * 2;
      if (d2 >= min * min || d2 === 0) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d, ny = dy / d;
      const overlap = (min - d) / 2;
      a.x -= nx * overlap; a.y -= ny * overlap;
      b.x += nx * overlap; b.y += ny * overlap;

      const rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
      if (rel <= 0) continue; // already separating
      const impulse = (rel * (1 + SHEET.restitution)) / 2;
      a.vx -= impulse * nx; a.vy -= impulse * ny;
      b.vx += impulse * nx; b.vy += impulse * ny;
      // A struck stone picks up a whisper of the shooter's handle.
      b.spin += a.spin * 0.12;
      a.spin *= 0.82;
      a.touched = true; b.touched = true;
      if (onCollide) onCollide(a, b, rel);
    }
  }

  return stones.some(s => s.inPlay && speedOf(s) > 0);
}

/**
 * Simulate a delivery on a cloned sheet until everything stops.
 * Used for the player's dotted aim preview and by the AI planner, so
 * both reason about exactly the ice the real stone will meet.
 * Returns the final cloned stones plus the shooter's path.
 */
export function simulate(stones, shooter, vx, vy, spin, sweepPlan = null) {
  const sim = stones.filter(s => s.id !== shooter.id).map(cloneStone);
  const shot = cloneStone(shooter);
  shot.x = SHEET.hackX; shot.y = 0;
  shot.vx = vx; shot.vy = vy; shot.spin = spin;
  shot.inPlay = true; shot.delivered = true; shot.touched = false; shot.crossedHog = false;
  sim.push(shot);
  const path = [{ x: shot.x, y: shot.y }];
  const dt = 1 / 120;
  for (let t = 0; t < 16; t += dt) {
    const sweep = sweepPlan ? sweepPlan(t, shot) : 0;
    const moving = step(sim, dt, { sweep, sweepStone: shot });
    if ((t * 120 | 0) % 4 === 0) path.push({ x: shot.x, y: shot.y });
    if (!moving) break;
  }
  path.push({ x: shot.x, y: shot.y });
  return { stones: sim, shooter: shot, path };
}

/**
 * Score an end the curling way: only the team with the stone closest to
 * the button scores, one point for each of its stones in the house that
 * sits closer than the opponent's best. A blank end scores nobody and
 * the hammer stays where it is.
 */
export function scoreEnd(stones) {
  const counting = stones
    .filter(inHouse)
    .map(s => ({ team: s.team, d: distToButton(s) }))
    .sort((p, q) => p.d - q.d);
  if (!counting.length) return { scorer: null, points: 0, counting };
  const scorer = counting[0].team;
  let points = 0;
  for (const c of counting) {
    if (c.team !== scorer) break;
    points++;
  }
  return { scorer, points, counting };
}

/** Stones currently counting for `team` if the end stopped right now. */
export function liveCount(stones, team) {
  const r = scoreEnd(stones);
  return r.scorer === team ? r.points : 0;
}

/**
 * A guard is a stone in play in front of the house, between hog line and
 * tee, close enough to the centre to block a draw. The free-guard-zone
 * rule protects these early in an end.
 */
export function isGuard(s) {
  return s.inPlay && s.delivered && !inHouse(s) &&
    s.x > SHEET.hogX && s.x < SHEET.teeX && Math.abs(s.y) < 1.7;
}

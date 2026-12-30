// ai.js — Glacier, the opposing skip.
//
// Glacier does not throw at random targets. For every delivery it builds
// a menu of real curling shots — draws to the button, guards, freezes,
// hit-and-rolls, peel takeouts — then plays each candidate out on a
// cloned sheet with the same physics integrator the real stone will
// meet, and scores the position that results. The evaluation understands
// the things a skip understands: who is counting and by how much, whether
// a guard protects the shot stone, whether the hammer is still to come,
// and whether blanking the end is worth more than a single point.
//
// Difficulty is execution error, not stupidity: on Rookie the chosen
// shot is delivered with a shaky hand, on Olympic the hand barely
// trembles. The thinking is the same, so the player can learn to read it.

import { SHEET, simulate, scoreEnd, distToButton, inHouse, isGuard, weightFor } from './physics.js';

export const DIFFICULTIES = {
  rookie: { name: 'Rookie', angleErr: 0.016, powerErr: 0.055, spinErr: 0.35 },
  club: { name: 'Club', angleErr: 0.008, powerErr: 0.028, spinErr: 0.18 },
  olympic: { name: 'Olympic', angleErr: 0.0035, powerErr: 0.013, spinErr: 0.08 },
};

/**
 * How good is this sheet for `team`, roughly in points? Counting stones
 * dominate; guards in front of a counting stone add shelter value; a
 * stone buried behind a guard is worth more than one sitting open.
 */
export function evaluate(stones, team) {
  const foe = team === 'ai' ? 'player' : 'ai';
  const result = scoreEnd(stones);
  let value = 0;
  if (result.scorer === team) value += 1.6 + result.points * 1.15;
  else if (result.scorer === foe) value -= 1.6 + result.points * 1.15;

  const guards = stones.filter(isGuard);
  for (const s of stones) {
    if (!s.inPlay || !s.delivered) continue;
    const d = distToButton(s);
    const sign = s.team === team ? 1 : -1;
    if (inHouse(s)) {
      // Proximity to the button is worth a fraction of a point even when
      // it is not counting yet: it is a stone the other skip must move.
      value += sign * Math.max(0, 0.55 - d * 0.22);
      // Buried behind a friendly guard: hard to remove cleanly.
      const sheltered = guards.some(g => g.team === s.team &&
        Math.abs(g.y - s.y) < 0.75 && g.x < s.x);
      if (sheltered) value += sign * 0.35;
    } else if (isGuard(s)) {
      value += sign * (Math.abs(s.y) < 0.8 ? 0.42 : 0.2);
    }
  }
  return value;
}

/** Candidate deliveries: aim point, release speed, handle, and a name. */
function candidates(stones, team, ctx) {
  const foe = team === 'ai' ? 'player' : 'ai';
  const list = [];
  const add = (label, aimX, aimY, power, spin) => list.push({ label, aimX, aimY, power, spin });

  const foeStones = stones.filter(s => s.inPlay && s.delivered && s.team === foe)
    .sort((a, b) => distToButton(a) - distToButton(b));
  const myStones = stones.filter(s => s.inPlay && s.delivered && s.team === team)
    .sort((a, b) => distToButton(a) - distToButton(b));
  const counting = scoreEnd(stones);
  const foeCounting = counting.scorer === foe;
  const lastStone = ctx.stonesLeft[team] === 1;

  // Draws: to the button, and to either side of it when the middle is
  // crowded. Aim is offset against the curl so the bend brings it home.
  for (const spin of [-1.4, -0.8, 0.8, 1.4]) {
    const curlAllowance = spin * 0.62;
    add('draw to the button', SHEET.teeX, -curlAllowance,
      weightFor(SHEET.teeX - SHEET.hackX) * 1.005, spin);
    add('draw to the four-foot', SHEET.teeX - 0.55, 0.75 - curlAllowance,
      weightFor(SHEET.teeX - 0.55 - SHEET.hackX), spin);
    add('draw to the four-foot', SHEET.teeX - 0.55, -0.75 - curlAllowance,
      weightFor(SHEET.teeX - 0.55 - SHEET.hackX), spin);
  }

  // Guards: centre guard when ahead or holding hammer, corner guard to
  // build a side. Short weight, gentle handle.
  if (!lastStone) {
    for (const gy of [0, 0.95, -0.95]) {
      for (const spin of [-0.7, 0.7]) {
        add(gy === 0 ? 'centre guard' : 'corner guard',
          SHEET.teeX - 3.4, gy - spin * 0.45,
          weightFor(SHEET.teeX - 3.4 - SHEET.hackX) * 1.01, spin);
      }
    }
  }

  // Takeouts on the opponent's best stones, at peel weight and at
  // hit-and-stay weight. Aim through the stone, slightly against curl.
  for (const target of foeStones.slice(0, 3)) {
    if (!inHouse(target) && !isGuard(target)) continue;
    for (const spin of [-0.5, 0.5]) {
      for (const extra of [1.9, 2.9]) {
        add(inHouse(target) ? 'takeout' : 'peel the guard',
          target.x + 2.5, target.y - spin * 0.22,
          weightFor(target.x - SHEET.hackX) + extra, spin);
      }
    }
    // Freeze: draw weight that stops touching the opponent's stone.
    if (inHouse(target)) {
      for (const spin of [-0.9, 0.9]) {
        add('freeze', target.x - 0.62, target.y - spin * 0.55,
          weightFor(target.x - 0.62 - SHEET.hackX) * 1.01, spin);
      }
    }
  }

  // Raise a friendly guard into the house when one sits on the centre.
  for (const g of myStones.filter(isGuard).slice(0, 2)) {
    for (const spin of [-0.4, 0.4]) {
      add('raise the guard', g.x + 2.5, g.y - spin * 0.2,
        weightFor(g.x - SHEET.hackX) + 1.15, spin);
    }
  }

  // With hammer and the last stone, a blank can be worth more than one:
  // the peel-everything option is already in the menu; evaluation adds
  // the blank bonus in chooseShot.
  if (foeCounting && foeStones.length && !lastStone) {
    // Already covered by takeouts; nothing extra needed.
  }
  return list;
}

/**
 * Pick Glacier's delivery. ctx: { stonesLeft: {player, ai}, hammer,
 * end, totalEnds, score: {player, ai} }. rng is injected so screenshot
 * scenes and tests can be deterministic.
 * Returns { label, angle, power, spin, sweep } where sweep is 0..1
 * effort Glacier's sweepers will put in once the stone is running.
 */
export function chooseShot(stones, shooter, ctx, difficulty, rng) {
  const team = shooter.team;
  const menu = candidates(stones, team, ctx);
  let best = null;

  for (const c of menu) {
    const angle = Math.atan2(c.aimY - 0, c.aimX - SHEET.hackX);
    const vx = Math.cos(angle) * c.power;
    const vy = Math.sin(angle) * c.power;
    const { stones: after } = simulate(stones, shooter, vx, vy, c.spin);
    let value = evaluate(after, team);

    // Endgame sense: with hammer, blanking beats scoring one; without
    // hammer, forcing one is a small win and giving up two is a disaster
    // the raw count already punishes.
    const result = scoreEnd(after);
    const myLast = ctx.stonesLeft[team] === 1;
    if (myLast && ctx.hammer === team) {
      if (result.scorer === null) value += 0.55;          // keep hammer
      else if (result.scorer === team && result.points === 1) value -= 0.3;
    }
    if (myLast && ctx.hammer !== team && result.scorer === team) value += 0.25;

    // A whisper of variety so identical sheets do not always produce the
    // identical shot.
    value += (rng() - 0.5) * 0.04;
    if (!best || value > best.value) best = { ...c, angle, value };
  }

  // Execution error by difficulty. Angle error is in radians at the
  // hack; power error is a fraction of release speed.
  const err = DIFFICULTIES[difficulty] || DIFFICULTIES.club;
  const gauss = () => (rng() + rng() + rng() - 1.5) / 1.5;
  const angle = best.angle + gauss() * err.angleErr;
  const power = Math.min(SHEET.maxPower, best.power * (1 + gauss() * err.powerErr));
  const spin = Math.max(-2, Math.min(2, best.spin + gauss() * err.spinErr));

  // Glacier sweeps draws hard and leaves takeouts alone, like a skip who
  // trusts the call.
  const sweep = /draw|guard|freeze/.test(best.label) ? 0.75 : 0.15;
  return { label: best.label, angle, power, spin, sweep };
}

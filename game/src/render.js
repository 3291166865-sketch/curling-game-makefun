// render.js — drawing the arena.
//
// One fixed logical stage, 1280x800, scaled to fit the window. The sheet
// runs left to right: hack, hog line, free-guard zone, house. A
// scoreboard band sits above it and a control deck below, with a
// magnified "house cam" inset so the counting stones can be read at a
// glance — the same reason broadcasts cut to the overhead camera.
//
// The ice is painted once onto an offscreen canvas: pebbled texture,
// skate scratches, painted rings and lines. Per frame we only draw what
// moves — stones with granite speckle and rotating handles, the dotted
// aim preview, broom heads and the shiny swept trail they leave, ice
// chips from collisions, and the HUD.

import { SHEET, TEAMS, distToButton, inHouse, scoreEnd } from './physics.js';

export const STAGE = { w: 1280, h: 800 };
const SCALE = 47.5;                       // pixels per sheet-metre
const ORIGIN_X = 74;                      // pixel of world x = 0
const CENTRE_Y = 326;                     // pixel of world y = 0

export const toPx = (x, y) => ({ x: ORIGIN_X + x * SCALE, y: CENTRE_Y + y * SCALE });
export const toWorld = (px, py) => ({ x: (px - ORIGIN_X) / SCALE, y: (py - CENTRE_Y) / SCALE });
export const pxPerMetre = SCALE;

// Deterministic pseudo-random for texture and speckle, so the ice looks
// the same on every load and in every screenshot.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

let iceCanvas = null;
function buildIce() {
  const c = document.createElement('canvas');
  c.width = STAGE.w; c.height = STAGE.h;
  const g = c.getContext('2d');
  const rand = rng(20261228);

  // Arena darkness with a cold glow over the sheet.
  const bg = g.createRadialGradient(640, 330, 120, 640, 380, 900);
  bg.addColorStop(0, '#1d2b3f'); bg.addColorStop(0.55, '#101a29'); bg.addColorStop(1, '#070d16');
  g.fillStyle = bg; g.fillRect(0, 0, STAGE.w, STAGE.h);

  // Crowd speckle in the stands above and below the boards.
  for (let i = 0; i < 2600; i++) {
    const y = rand() < 0.5 ? 96 + rand() * 34 : 512 + rand() * 30;
    g.fillStyle = `hsla(${200 + rand() * 140}, 35%, ${28 + rand() * 38}%, ${0.25 + rand() * 0.5})`;
    g.fillRect(rand() * STAGE.w, y, 2.4, 2.4);
  }

  // Boards.
  const tl = toPx(-0.75, -3.42), br = toPx(24.35, 3.42);
  g.fillStyle = '#0b2e4f';
  roundRect(g, tl.x - 14, tl.y - 14, br.x - tl.x + 28, br.y - tl.y + 28, 18); g.fill();
  g.strokeStyle = '#2f7fe0'; g.lineWidth = 3;
  roundRect(g, tl.x - 14, tl.y - 14, br.x - tl.x + 28, br.y - tl.y + 28, 18); g.stroke();
  // Sponsor-style boards text (all invented for this club).
  g.font = '700 15px system-ui, sans-serif'; g.textAlign = 'center';
  g.fillStyle = 'rgba(190,220,255,0.75)';
  g.fillText('P I N E A P P L E   C U R L I N G   C L U B', 330, tl.y - 22);
  g.fillText('H A M M E R   &   H O U S E', 950, tl.y - 22);
  g.fillStyle = 'rgba(255,205,120,0.8)';
  g.fillText('S W E E P   H A R D   ·   S T A Y   C O O L', 640, br.y + 32);

  // The ice itself.
  const iceGrad = g.createLinearGradient(0, tl.y, 0, br.y);
  iceGrad.addColorStop(0, '#dceefb'); iceGrad.addColorStop(0.5, '#f4faff'); iceGrad.addColorStop(1, '#cfe6f7');
  g.fillStyle = iceGrad;
  roundRect(g, tl.x, tl.y, br.x - tl.x, br.y - tl.y, 10); g.fill();

  g.save();
  roundRect(g, tl.x, tl.y, br.x - tl.x, br.y - tl.y, 10); g.clip();

  // Pebble: thousands of tiny frozen droplets catching the light.
  for (let i = 0; i < 9000; i++) {
    const x = tl.x + rand() * (br.x - tl.x), y = tl.y + rand() * (br.y - tl.y);
    g.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.5)' : 'rgba(150,190,225,0.28)';
    g.beginPath(); g.arc(x, y, 0.7 + rand() * 1.1, 0, 7); g.fill();
  }
  // Skate scratches and old slide paths.
  g.lineWidth = 1;
  for (let i = 0; i < 130; i++) {
    const x = tl.x + rand() * (br.x - tl.x), y = tl.y + rand() * (br.y - tl.y);
    const len = 20 + rand() * 90, a = (rand() - 0.5) * 0.5;
    g.strokeStyle = `rgba(255,255,255,${0.12 + rand() * 0.2})`;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke();
  }
  // Floodlight sheen bands.
  for (const fx of [240, 640, 1040]) {
    const sheen = g.createRadialGradient(fx, CENTRE_Y, 10, fx, CENTRE_Y, 330);
    sheen.addColorStop(0, 'rgba(255,255,255,0.20)'); sheen.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = sheen; g.fillRect(fx - 330, tl.y, 660, br.y - tl.y);
  }

  // Free-guard zone tint between hog line and the house.
  const hog = toPx(SHEET.hogX, 0), tee = toPx(SHEET.teeX, 0);
  g.fillStyle = 'rgba(47,127,224,0.07)';
  g.fillRect(hog.x, tl.y, tee.x - SHEET.houseR * SCALE - hog.x, br.y - tl.y);

  // The house: 12-foot, 8-foot, 4-foot rings and the button.
  const ring = (r, fill) => {
    g.fillStyle = fill; g.beginPath(); g.arc(tee.x, tee.y, r * SCALE, 0, 7); g.fill();
  };
  ring(SHEET.houseR, '#1c5fae');
  ring(1.22, '#f7fbff');
  ring(0.61, '#d63a47');
  ring(0.15, '#f7fbff');
  g.strokeStyle = 'rgba(20,50,90,0.35)'; g.lineWidth = 1.5;
  for (const r of [SHEET.houseR, 1.22, 0.61]) {
    g.beginPath(); g.arc(tee.x, tee.y, r * SCALE, 0, 7); g.stroke();
  }

  // Lines: centre, hog, tee, back, and the side lines.
  const line = (x, color, w, dash = []) => {
    const p = toPx(x, 0);
    g.strokeStyle = color; g.lineWidth = w; g.setLineDash(dash);
    g.beginPath(); g.moveTo(p.x, tl.y); g.lineTo(p.x, br.y); g.stroke(); g.setLineDash([]);
  };
  g.strokeStyle = 'rgba(28,95,174,0.55)'; g.lineWidth = 2; g.setLineDash([10, 8]);
  g.beginPath(); g.moveTo(tl.x, CENTRE_Y); g.lineTo(br.x, CENTRE_Y); g.stroke(); g.setLineDash([]);
  line(SHEET.hogX, '#d63a47', 5);
  line(SHEET.teeX, 'rgba(28,95,174,0.8)', 3);
  line(SHEET.backX, 'rgba(28,95,174,0.8)', 3);
  for (const sy of [-SHEET.sideY, SHEET.sideY]) {
    const p = toPx(0, sy);
    g.strokeStyle = 'rgba(28,95,174,0.65)'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(tl.x, p.y); g.lineTo(br.x, p.y); g.stroke();
  }

  // Hack footholds at the delivery end.
  const hack = toPx(SHEET.hackX, 0);
  g.fillStyle = '#274b73';
  for (const dy of [-16, 16]) { roundRect(g, hack.x - 26, hack.y + dy - 5, 30, 10, 4); g.fill(); }

  // Small painted labels a real sheet would not have, but a player needs.
  g.font = '700 12px system-ui, sans-serif'; g.fillStyle = 'rgba(23,74,134,0.75)';
  g.textAlign = 'center';
  g.fillText('HOG LINE', hog.x, tl.y + 20);
  g.fillText('FREE-GUARD ZONE', (hog.x + tee.x - SHEET.houseR * SCALE) / 2, br.y - 12);
  g.fillText('THE HOUSE', tee.x, tl.y + 20);
  g.fillText('HACK', hack.x, br.y - 12);

  g.restore();
  return c;
}

export function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function drawStone(g, s, opts = {}) {
  const scale = opts.scale || SCALE;
  const p = opts.at || toPx(s.x, s.y);
  const r = SHEET.stoneR * scale;
  const team = TEAMS[s.team];

  // Soft shadow, offset away from the floodlights.
  g.fillStyle = 'rgba(15,40,70,0.30)';
  g.beginPath(); g.ellipse(p.x + r * 0.22, p.y + r * 0.34, r * 1.02, r * 0.82, 0, 0, 7); g.fill();

  // Granite body.
  const body = g.createRadialGradient(p.x - r * 0.35, p.y - r * 0.4, r * 0.15, p.x, p.y, r);
  body.addColorStop(0, '#fdfefe'); body.addColorStop(0.55, '#cfd9e2'); body.addColorStop(1, '#8fa3b5');
  g.fillStyle = body;
  g.beginPath(); g.arc(p.x, p.y, r, 0, 7); g.fill();
  g.strokeStyle = 'rgba(60,85,110,0.55)'; g.lineWidth = Math.max(1, r * 0.06); g.stroke();

  // Speckle, fixed per stone so it does not swim as the stone slides.
  const rand = rng(s.id * 7919 + 13);
  g.fillStyle = 'rgba(90,115,140,0.5)';
  for (let i = 0; i < 26; i++) {
    const a = rand() * 7, d = Math.sqrt(rand()) * r * 0.88;
    g.beginPath(); g.arc(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, r * 0.045, 0, 7); g.fill();
  }

  // Running band shadow near the rim, then the coloured handle assembly.
  g.strokeStyle = 'rgba(70,95,120,0.35)'; g.lineWidth = r * 0.16;
  g.beginPath(); g.arc(p.x, p.y, r * 0.8, 0, 7); g.stroke();

  const cap = g.createRadialGradient(p.x - r * 0.2, p.y - r * 0.25, r * 0.1, p.x, p.y, r * 0.62);
  cap.addColorStop(0, team.light); cap.addColorStop(0.6, team.color); cap.addColorStop(1, team.dark);
  g.fillStyle = cap;
  g.beginPath(); g.arc(p.x, p.y, r * 0.6, 0, 7); g.fill();

  // Handle bar, rotating with the stone's handle.
  g.save();
  g.translate(p.x, p.y); g.rotate(s.angle || 0);
  g.fillStyle = team.dark;
  roundRect(g, -r * 0.52, -r * 0.13, r * 1.04, r * 0.26, r * 0.13); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.85)';
  roundRect(g, -r * 0.52, -r * 0.13, r * 1.04, r * 0.09, r * 0.05); g.fill();
  g.restore();

  // Specular kiss.
  g.fillStyle = 'rgba(255,255,255,0.75)';
  g.beginPath(); g.ellipse(p.x - r * 0.38, p.y - r * 0.45, r * 0.2, r * 0.11, -0.7, 0, 7); g.fill();

  if (opts.counting) {
    g.strokeStyle = '#ffcf4d'; g.lineWidth = 3;
    g.setLineDash([6, 5]);
    g.beginPath(); g.arc(p.x, p.y, r + 6 + Math.sin(opts.time * 4) * 1.5, 0, 7); g.stroke();
    g.setLineDash([]);
  }
}

function drawBrooms(g, stone, effort, time) {
  if (!stone || effort <= 0.03) return;
  const sp = Math.hypot(stone.vx, stone.vy);
  if (sp < 0.15) return;
  const ux = stone.vx / sp, uy = stone.vy / sp;
  const p = toPx(stone.x, stone.y);
  // Two broom heads scrubbing just ahead of the stone, out of phase.
  for (let i = 0; i < 2; i++) {
    const ahead = SHEET.stoneR * SCALE + 16 + i * 13;
    const sway = Math.sin(time * 26 + i * 2.4) * (7 + effort * 9);
    const bx = p.x + ux * ahead - uy * sway;
    const by = p.y + uy * ahead + ux * sway;
    const ang = Math.atan2(uy, ux) + Math.PI / 2 + Math.sin(time * 26 + i * 2.4) * 0.35;
    g.save(); g.translate(bx, by); g.rotate(ang);
    // Shaft reaching back toward the sweeper.
    g.strokeStyle = '#7a4a21'; g.lineWidth = 4;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(26, -44); g.stroke();
    // Brush head.
    g.fillStyle = i ? '#f2b134' : '#e33f4e';
    roundRect(g, -17, -6, 34, 12, 5); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.8)';
    for (let b = -14; b <= 14; b += 4) g.fillRect(b, 4, 2, 6);
    g.restore();
  }
  // Warm glow where the brooms are working the ice.
  const glow = g.createRadialGradient(p.x + ux * 34, p.y + uy * 34, 4, p.x + ux * 34, p.y + uy * 34, 58);
  glow.addColorStop(0, `rgba(255,214,120,${0.28 * effort})`);
  glow.addColorStop(1, 'rgba(255,214,120,0)');
  g.fillStyle = glow;
  g.beginPath(); g.arc(p.x + ux * 34, p.y + uy * 34, 58, 0, 7); g.fill();
}

function panel(g, x, y, w, h, fill = 'rgba(13,24,40,0.88)') {
  g.fillStyle = fill;
  roundRect(g, x, y, w, h, 14); g.fill();
  g.strokeStyle = 'rgba(140,190,240,0.35)'; g.lineWidth = 1.5;
  roundRect(g, x, y, w, h, 14); g.stroke();
}

function teamCard(g, x, teamId, state, alignRight) {
  const team = TEAMS[teamId];
  const active = state.turn === teamId && ['aim', 'charge', 'slide', 'aiThink'].includes(state.phase);
  panel(g, x, 14, 330, 66, active ? 'rgba(24,44,72,0.95)' : 'rgba(13,24,40,0.82)');
  if (active) {
    g.strokeStyle = team.color; g.lineWidth = 2.5;
    roundRect(g, x, 14, 330, 66, 14); g.stroke();
  }
  // Team stone swatch.
  drawStone(g, { id: teamId === 'player' ? 901 : 902, team: teamId, angle: 0.5 },
    { at: { x: alignRight ? x + 296 : x + 34, y: 47 }, scale: 62 });
  g.textAlign = alignRight ? 'right' : 'left';
  const tx = alignRight ? x + 262 : x + 68;
  g.fillStyle = '#eaf4ff'; g.font = '800 21px system-ui, sans-serif';
  g.fillText(team.name, tx, 42);
  g.fillStyle = 'rgba(190,220,255,0.8)'; g.font = '600 13px system-ui, sans-serif';
  const hammerNote = state.hammer === teamId ? ' · HAMMER' : '';
  g.fillText(`${team.label} stones${hammerNote}`, tx, 64);
  // Score, big.
  g.textAlign = alignRight ? 'left' : 'right';
  g.fillStyle = '#ffffff'; g.font = '900 44px system-ui, sans-serif';
  g.fillText(String(state.score[teamId]), alignRight ? x + 22 : x + 308, 62);
  // Stones remaining this end, as pips.
  const left = state.stonesLeft[teamId];
  for (let i = 0; i < 8; i++) {
    const px = alignRight ? x + 308 - i * 17 : x + 22 + i * 17;
    g.fillStyle = i < left ? team.color : 'rgba(160,190,225,0.22)';
    g.beginPath(); g.arc(px, 90, 6, 0, 7); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = 1; g.stroke();
  }
}

function drawScoreboard(g, state) {
  teamCard(g, 26, 'player', state, false);
  teamCard(g, STAGE.w - 356, 'ai', state, true);
  // Centre: end, hammer, live count.
  panel(g, 470, 14, 340, 66);
  g.textAlign = 'center';
  g.fillStyle = '#ffffff'; g.font = '900 26px system-ui, sans-serif';
  g.fillText(`END ${state.end} / ${state.totalEnds}`, 640, 44);
  const live = scoreEnd(state.stones);
  g.font = '700 15px system-ui, sans-serif';
  g.fillStyle = '#ffcf4d';
  const hammerName = TEAMS[state.hammer].name;
  let liveText = live.scorer
    ? `${TEAMS[live.scorer].name} counting ${live.points}`
    : 'house is blank';
  g.fillText(`HAMMER: ${hammerName}   ·   ${liveText}`, 640, 68);
}

function drawControlDeck(g, state) {
  panel(g, 26, 556, 880, 220);
  g.textAlign = 'left';
  g.fillStyle = '#ffffff'; g.font = '800 24px system-ui, sans-serif';
  g.fillText(state.message, 52, 596);
  g.fillStyle = 'rgba(200,228,255,0.92)'; g.font = '600 16px system-ui, sans-serif';
  wrapText(g, state.subMessage, 52, 624, 640, 21);

  // Power meter with named weight zones.
  const mx = 52, my = 690, mw = 560, mh = 24;
  const grad = g.createLinearGradient(mx, 0, mx + mw, 0);
  grad.addColorStop(0, '#2fbf71'); grad.addColorStop(0.45, '#f2d13d');
  grad.addColorStop(0.72, '#f28c28'); grad.addColorStop(1, '#e33f4e');
  g.fillStyle = 'rgba(255,255,255,0.12)';
  roundRect(g, mx, my, mw, mh, 8); g.fill();
  const frac = Math.max(0, Math.min(1, state.aim.power / SHEET.maxPower));
  g.save(); roundRect(g, mx, my, mw, mh, 8); g.clip();
  g.fillStyle = grad; g.fillRect(mx, my, mw * frac, mh);
  g.restore();
  g.strokeStyle = 'rgba(200,230,255,0.5)'; roundRect(g, mx, my, mw, mh, 8); g.stroke();
  g.font = '700 12px system-ui, sans-serif'; g.fillStyle = 'rgba(220,240,255,0.9)';
  g.textAlign = 'center';
  // Zone ticks: guard ~4.6, draw ~5.9, takeout ~8.4 release speed.
  for (const [v, label] of [[4.6, 'GUARD'], [5.9, 'DRAW'], [8.4, 'TAKEOUT']]) {
    const zx = mx + (v / SHEET.maxPower) * mw;
    g.fillRect(zx - 1, my - 5, 2, 6);
    g.fillText(label, zx, my - 10);
  }
  g.textAlign = 'left'; g.font = '800 15px system-ui, sans-serif'; g.fillStyle = '#fff';
  g.fillText(`POWER ${state.aim.power.toFixed(1)}`, mx, my + mh + 24);

  // Spin dial: a curved gauge from out-turn to in-turn.
  const cx = 730, cy = 694, cr = 50;
  g.strokeStyle = 'rgba(180,215,250,0.4)'; g.lineWidth = 8;
  g.beginPath(); g.arc(cx, cy, cr, Math.PI * 0.85, Math.PI * 2.15); g.stroke();
  const spinFrac = (state.aim.spin + 2) / 4;
  g.strokeStyle = state.aim.spin >= 0 ? '#f2b134' : '#2fbf71';
  g.beginPath(); g.arc(cx, cy, cr, Math.PI * 0.85, Math.PI * (0.85 + 1.3 * spinFrac)); g.stroke();
  const na = Math.PI * (0.85 + 1.3 * spinFrac);
  g.strokeStyle = '#fff'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(na) * (cr - 8), cy + Math.sin(na) * (cr - 8)); g.stroke();
  g.fillStyle = '#fff'; g.font = '800 14px system-ui, sans-serif'; g.textAlign = 'center';
  g.fillText('HANDLE', cx, cy + 26);
  g.font = '700 13px system-ui, sans-serif'; g.fillStyle = 'rgba(200,228,255,0.95)';
  const spinLabel = Math.abs(state.aim.spin) < 0.15 ? 'straight'
    : `${state.aim.spin > 0 ? 'in-turn' : 'out-turn'} ${Math.abs(state.aim.spin).toFixed(1)}`;
  g.fillText(spinLabel, cx, cy + 46);
  g.fillText('Q / E or wheel', cx, cy - cr - 12);

  // Controls reminder, small but always there.
  g.textAlign = 'left'; g.font = '600 13.5px system-ui, sans-serif';
  g.fillStyle = 'rgba(175,210,245,0.85)';
  g.fillText(state.controlsHint, 52, 758);
}

function wrapText(g, text, x, y, maxWidth, lineHeight) {
  const words = String(text).split(' ');
  let line = '', yy = y;
  for (const word of words) {
    const test = line ? line + ' ' + word : word;
    if (g.measureText(test).width > maxWidth && line) {
      g.fillText(line, x, yy); line = word; yy += lineHeight;
    } else line = test;
  }
  if (line) g.fillText(line, x, yy);
  return yy;
}

/** Magnified overhead view of the house, bottom-right. */
function drawHouseCam(g, state) {
  const cx = 1096, cy = 666, r = 104;
  panel(g, cx - r - 14, cy - r - 14, (r + 14) * 2, (r + 14) * 2);
  g.save();
  g.beginPath(); g.arc(cx, cy, r, 0, 7); g.clip();
  const zoom = 56; // pixels per sheet-metre in the inset
  const map = (x, y) => ({ x: cx + (x - SHEET.teeX) * zoom, y: cy + y * zoom });
  g.fillStyle = '#eaf5fe'; g.fillRect(cx - r, cy - r, r * 2, r * 2);
  const ring = (rad, fill) => {
    g.fillStyle = fill; g.beginPath(); g.arc(cx, cy, rad * zoom, 0, 7); g.fill();
  };
  ring(SHEET.houseR, '#1c5fae'); ring(1.22, '#f7fbff'); ring(0.61, '#d63a47'); ring(0.15, '#f7fbff');
  g.strokeStyle = 'rgba(28,95,174,0.7)'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(cx, cy - r); g.lineTo(cx, cy + r); g.stroke();
  g.beginPath(); g.moveTo(cx - r, cy); g.lineTo(cx + r, cy); g.stroke();

  const live = scoreEnd(state.stones);
  const countingIds = new Set();
  if (live.scorer) {
    for (const s of state.stones) {
      if (inHouse(s) && s.team === live.scorer &&
          distToButton(s) < (live.counting.find(c => c.team !== live.scorer)?.d ?? Infinity)) {
        countingIds.add(s.id);
      }
    }
  }
  const sorted = [...state.stones].filter(s => s.inPlay && s.delivered)
    .sort((a, b) => a.y - b.y);
  for (const s of sorted) {
    const p = map(s.x, s.y);
    if (Math.hypot(p.x - cx, p.y - cy) > r + 30) continue;
    drawStone(g, s, { at: p, scale: zoom, counting: countingIds.has(s.id), time: state.time });
  }
  g.restore();
  g.strokeStyle = 'rgba(140,190,240,0.55)'; g.lineWidth = 2;
  g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke();
  g.fillStyle = '#fff'; g.font = '800 14px system-ui, sans-serif'; g.textAlign = 'center';
  g.fillText('HOUSE CAM', cx, cy - r - 22 + 14);
  g.font = '700 12px system-ui, sans-serif'; g.fillStyle = '#ffcf4d';
  g.fillText(live.scorer ? `${TEAMS[live.scorer].name} counting ${live.points}` : 'blank house', cx, cy + r + 24);
}

function drawAim(g, state) {
  if (!['aim', 'charge'].includes(state.phase) || state.turn !== 'player') return;
  // Dotted preview of the exact simulated path, curl included.
  const path = state.previewPath || [];
  for (let i = 2; i < path.length; i += 2) {
    const p = toPx(path[i].x, path[i].y);
    const fade = 1 - i / path.length;
    g.fillStyle = `rgba(255,255,255,${0.25 + fade * 0.65})`;
    g.beginPath(); g.arc(p.x, p.y, 3.4, 0, 7); g.fill();
    g.strokeStyle = 'rgba(23,74,134,0.6)'; g.lineWidth = 1; g.stroke();
  }
  if (path.length) {
    const end = path[path.length - 1];
    const p = toPx(end.x, end.y);
    // Ghost stone where the preview comes to rest.
    g.globalAlpha = 0.45;
    drawStone(g, { id: 777, team: 'player', angle: state.aim.spin }, { at: p });
    g.globalAlpha = 1;
    g.strokeStyle = '#ffcf4d'; g.lineWidth = 2.5;
    g.beginPath(); g.arc(p.x, p.y, SHEET.stoneR * SCALE + 7, 0, 7); g.stroke();
  }
  // Aim target marker where the mouse is pointing.
  const t = toPx(state.aim.targetX, state.aim.targetY);
  g.strokeStyle = 'rgba(227,63,78,0.9)'; g.lineWidth = 2;
  g.beginPath(); g.arc(t.x, t.y, 11, 0, 7); g.stroke();
  g.beginPath();
  g.moveTo(t.x - 16, t.y); g.lineTo(t.x - 5, t.y);
  g.moveTo(t.x + 5, t.y); g.lineTo(t.x + 16, t.y);
  g.moveTo(t.x, t.y - 16); g.lineTo(t.x, t.y - 5);
  g.moveTo(t.x, t.y + 5); g.lineTo(t.x, t.y + 16);
  g.stroke();
}

function drawMenu(g, state) {
  g.fillStyle = 'rgba(5,12,22,0.62)';
  g.fillRect(0, 0, STAGE.w, STAGE.h);
  panel(g, 300, 128, 680, 520, 'rgba(10,22,38,0.96)');
  g.textAlign = 'center';
  g.fillStyle = '#ffcf4d'; g.font = '900 54px Georgia, serif';
  g.fillText('HAMMER & HOUSE', 640, 205);
  g.fillStyle = '#cfe8ff'; g.font = '600 19px system-ui, sans-serif';
  g.fillText('A curling duel against Glacier, the sapphire skip.', 640, 240);
  g.font = '500 16.5px system-ui, sans-serif'; g.fillStyle = 'rgba(220,240,255,0.94)';
  const lines = [
    'Eight stones each per end. Closest to the button scores,',
    'one point per stone that beats the opponent\u2019s best.',
    'The team that scores gives up the hammer — last stone.',
    'Guards are protected early: the free-guard-zone rule applies.',
  ];
  lines.forEach((l, i) => g.fillText(l, 640, 282 + i * 25));

  // Difficulty and match-length choices, highlighted.
  const choice = (x, y, w, label, selected) => {
    g.fillStyle = selected ? '#e33f4e' : 'rgba(60,100,150,0.45)';
    roundRect(g, x, y, w, 44, 10); g.fill();
    g.strokeStyle = selected ? '#ffd9dd' : 'rgba(160,205,250,0.5)'; g.lineWidth = 1.5;
    roundRect(g, x, y, w, 44, 10); g.stroke();
    g.fillStyle = '#fff'; g.font = '800 17px system-ui, sans-serif';
    g.fillText(label, x + w / 2, y + 29);
  };
  g.fillStyle = 'rgba(190,220,255,0.9)'; g.font = '700 14px system-ui, sans-serif';
  g.fillText('GLACIER\u2019S HAND  (keys 1 · 2 · 3)', 640, 420);
  choice(360, 434, 170, '1  ROOKIE', state.difficulty === 'rookie');
  choice(555, 434, 170, '2  CLUB', state.difficulty === 'club');
  choice(750, 434, 170, '3  OLYMPIC', state.difficulty === 'olympic');
  g.fillStyle = 'rgba(190,220,255,0.9)'; g.font = '700 14px system-ui, sans-serif';
  g.fillText('MATCH LENGTH  (keys 4 · 5 · 6)', 640, 512);
  choice(400, 526, 140, '4  2 ENDS', state.totalEnds === 2);
  choice(570, 526, 140, '5  4 ENDS', state.totalEnds === 4);
  choice(740, 526, 140, '6  8 ENDS', state.totalEnds === 8);

  g.fillStyle = '#ffcf4d'; g.font = '900 24px system-ui, sans-serif';
  g.fillText('Click or press ENTER to step onto the ice', 640, 622);
}

function drawOverlay(g, state) {
  if (state.phase === 'menu') { drawMenu(g, state); return; }
  if (state.phase === 'endScore' || state.phase === 'gameOver') {
    g.fillStyle = 'rgba(5,12,22,0.45)';
    g.fillRect(0, 92, STAGE.w, 452);
    panel(g, 390, 196, 500, 250, 'rgba(10,22,38,0.95)');
    g.textAlign = 'center';
    g.fillStyle = '#ffcf4d'; g.font = '900 38px Georgia, serif';
    g.fillText(state.overlayTitle, 640, 262);
    g.fillStyle = '#eaf4ff'; g.font = '600 19px system-ui, sans-serif';
    state.overlayLines.forEach((l, i) => g.fillText(l, 640, 304 + i * 29));
    g.fillStyle = '#ffcf4d'; g.font = '800 19px system-ui, sans-serif';
    g.fillText(state.phase === 'gameOver' ? 'ENTER — play again' : 'ENTER / click — next end', 640, 424);
  }
  if (state.paused) {
    g.fillStyle = 'rgba(5,12,22,0.55)'; g.fillRect(0, 0, STAGE.w, STAGE.h);
    g.textAlign = 'center'; g.fillStyle = '#fff';
    g.font = '900 44px system-ui, sans-serif';
    g.fillText('PAUSED', 640, 400);
    g.font = '600 18px system-ui, sans-serif';
    g.fillText('P to resume · R to restart the match', 640, 436);
  }
}

/** Draw one full frame. `state` is main.js's game state object. */
export function draw(g, state) {
  if (!iceCanvas) iceCanvas = buildIce();
  g.drawImage(iceCanvas, 0, 0);

  // Swept trail: shiny streaks where brooms have polished the ice.
  for (const t of state.brushTrail) {
    const p = toPx(t.x, t.y);
    const a = Math.max(0, 0.17 * (1 - t.age / 7)) * t.strength;
    if (a <= 0.01) continue;
    g.fillStyle = `rgba(255,232,170,${a})`;
    g.beginPath(); g.ellipse(p.x, p.y, 21, 9, t.ang || 0, 0, 7); g.fill();
    g.fillStyle = `rgba(255,255,255,${a * 0.8})`;
    g.beginPath(); g.ellipse(p.x, p.y, 15, 6, t.ang || 0, 0, 7); g.fill();
  }

  // Slide trails under moving stones.
  for (const s of state.stones) {
    if (!s.inPlay || !s.trail || s.trail.length < 2) continue;
    g.strokeStyle = s.team === 'player' ? 'rgba(227,63,78,0.13)' : 'rgba(47,127,224,0.13)';
    g.lineWidth = SHEET.stoneR * SCALE * 0.8; g.lineCap = 'round';
    g.beginPath();
    s.trail.forEach((pt, i) => {
      const p = toPx(pt.x, pt.y);
      if (i === 0) g.moveTo(p.x, p.y); else g.lineTo(p.x, p.y);
    });
    g.stroke();
  }

  drawAim(g, state);

  // Stones, back to front so overlaps read correctly.
  const live = scoreEnd(state.stones);
  const foeBest = live.scorer
    ? (live.counting.find(c => c.team !== live.scorer)?.d ?? Infinity) : Infinity;
  const sorted = [...state.stones].filter(s => s.inPlay).sort((a, b) => a.y - b.y);
  for (const s of sorted) {
    const counting = live.scorer === s.team && inHouse(s) && distToButton(s) < foeBest;
    drawStone(g, s, { counting, time: state.time });
  }

  // Brooms over the running stone.
  if (state.phase === 'slide' && state.activeStone) {
    drawBrooms(g, state.activeStone, state.sweepEffort, state.time);
  }

  // Ice chips and sparkle particles.
  for (const p of state.particles) {
    g.fillStyle = `rgba(240,250,255,${Math.max(0, 1 - p.age / p.life)})`;
    g.beginPath(); g.arc(p.x, p.y, p.r, 0, 7); g.fill();
  }

  drawScoreboard(g, state);
  drawControlDeck(g, state);
  drawHouseCam(g, state);
  drawOverlay(g, state);

  // Vignette to seat the arena in the dark.
  const vg = g.createRadialGradient(640, 400, 420, 640, 400, 880);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.38)');
  g.fillStyle = vg; g.fillRect(0, 0, STAGE.w, STAGE.h);
}

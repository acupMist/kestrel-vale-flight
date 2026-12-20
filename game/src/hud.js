// Heads-up display and screens. Every instrument a pilot would scan is
// here — speed and altitude tapes, compass ribbon, attitude ball, engine
// and fuel — drawn in one consistent glass-cockpit style over the scene.

import { CONTROLS, MISSIONS, PLANE } from './config.js';
import { bearingTo, gradeFor } from './flight.js';
import { clamp, lerp } from './random.js';
import { RUNWAY, riverX, terrainHeight } from './world.js';

const PANEL = 'rgba(9,17,29,0.62)';
const PANEL_EDGE = 'rgba(159,216,255,0.35)';
const INK = '#eaf3fb';
const DIM = '#9db8cc';
const GOLD = '#ffd76a';
const TEAL = '#39d0c4';

function panel(ctx, x, y, w, h, r = 12) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = PANEL;
  ctx.fill();
  ctx.strokeStyle = PANEL_EDGE;
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

function text(ctx, str, x, y, size, colour = INK, align = 'left', weight = 600) {
  ctx.font = `${weight} ${size}px system-ui, "Segoe UI", sans-serif`;
  ctx.textAlign = align;
  ctx.fillStyle = colour;
  ctx.fillText(str, x, y);
}

export function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function drawHud(ctx, state, view) {
  const { w, h } = view;
  const u = h / 720;
  drawCompass(ctx, state, w, u);
  drawMissionCard(ctx, state, u);
  drawSpeedTape(ctx, state, view, u);
  drawAltitudeTape(ctx, state, view, u);
  drawAttitude(ctx, state, view, u);
  drawMinimap(ctx, state, view, u);
  drawTargetArrow(ctx, state, view, u);
  drawMessages(ctx, state, view, u);
  drawWarnings(ctx, state, view, u);
  if (view.touch) drawTouchControls(ctx, state, view, u);
}

function drawCompass(ctx, state, w, u) {
  const p = state.plane;
  const width = Math.min(560 * u, w * 0.52);
  const x0 = w / 2 - width / 2;
  const y = 14 * u;
  panel(ctx, x0, y, width, 44 * u, 10 * u);
  const headingDeg = ((p.heading * 180) / Math.PI % 360 + 360) % 360;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x0, y, width, 44 * u, 10 * u);
  ctx.clip();
  const pxPerDeg = width / 120;
  for (let d = -70; d <= 70; d += 5) {
    const deg = Math.round((headingDeg + d) / 5) * 5;
    const rel = deg - headingDeg;
    const x = w / 2 + rel * pxPerDeg;
    const norm = ((deg % 360) + 360) % 360;
    const major = norm % 30 === 0;
    ctx.strokeStyle = major ? INK : DIM;
    ctx.lineWidth = major ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y + 8 * u);
    ctx.lineTo(x, y + (major ? 20 : 15) * u);
    ctx.stroke();
    if (major) {
      const label = norm === 0 ? 'N' : norm === 90 ? 'E' : norm === 180 ? 'S' : norm === 270 ? 'W' : String(norm / 10);
      text(ctx, label, x, y + 37 * u, 15 * u, norm === 0 ? GOLD : INK, 'center', 700);
    }
  }
  ctx.restore();
  // Lubber line and digital heading.
  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.moveTo(w / 2 - 7 * u, y);
  ctx.lineTo(w / 2 + 7 * u, y);
  ctx.lineTo(w / 2, y + 11 * u);
  ctx.closePath();
  ctx.fill();
  panel(ctx, w / 2 - 34 * u, y + 48 * u, 68 * u, 26 * u, 7 * u);
  text(ctx, `${String(Math.round(headingDeg)).padStart(3, '0')}°`, w / 2, y + 67 * u, 17 * u, GOLD, 'center', 700);
}

function bar(ctx, x, y, w, h, frac, colour, label, value) {
  text(ctx, label, x, y + h * 0.82, h * 0.95, DIM, 'left', 700);
  const bx = x + w * 0.24;
  const bw = w * 0.52;
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.beginPath();
  ctx.roundRect(bx, y, bw, h, h / 2);
  ctx.fill();
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.roundRect(bx, y, Math.max(h, bw * clamp(frac, 0, 1)), h, h / 2);
  ctx.fill();
  text(ctx, value, x + w, y + h * 0.82, h * 0.95, INK, 'right', 700);
}

function drawMissionCard(ctx, state, u) {
  const p = state.plane;
  const x = 16 * u;
  const y = 16 * u;
  const w = 292 * u;
  panel(ctx, x, y, w, 148 * u, 14 * u);
  text(ctx, state.mission.name.toUpperCase(), x + 16 * u, y + 30 * u, 16 * u, GOLD, 'left', 800);
  const objective = state.nextRing < state.rings.length
    ? `Ring ${state.nextRing + 1} of ${state.rings.length}`
    : state.mission.requireLanding ? 'Land on runway 09' : 'Sortie complete';
  text(ctx, objective, x + 16 * u, y + 56 * u, 21 * u, INK, 'left', 700);
  text(ctx, `SCORE ${state.score.toLocaleString('en-US')}`, x + w - 16 * u, y + 30 * u, 16 * u, INK, 'right', 800);
  text(ctx, formatTime(state.elapsed), x + w - 16 * u, y + 56 * u, 19 * u, DIM, 'right', 700);
  // Ring pips.
  for (let i = 0; i < state.rings.length; i++) {
    const px = x + 16 * u + i * 19 * u;
    ctx.beginPath();
    ctx.arc(px + 6 * u, y + 76 * u, 6 * u, 0, Math.PI * 2);
    if (state.rings[i].done) { ctx.fillStyle = TEAL; ctx.fill(); }
    ctx.strokeStyle = i === state.nextRing ? GOLD : DIM;
    ctx.lineWidth = i === state.nextRing ? 2.6 : 1.6;
    ctx.stroke();
  }
  const fuelColour = p.fuel < 18 ? '#ff6b57' : p.fuel < 38 ? '#ffb45e' : '#7fe6a8';
  bar(ctx, x + 16 * u, y + 94 * u, w - 32 * u, 13 * u, p.fuel / 100, fuelColour, 'FUEL', `${Math.round(p.fuel)}`);
  const hullColour = p.hull < 35 ? '#ff6b57' : p.hull < 65 ? '#ffb45e' : '#7fd4ff';
  bar(ctx, x + 16 * u, y + 118 * u, w - 32 * u, 13 * u, p.hull / 100, hullColour, 'HULL', `${Math.round(p.hull)}%`);
}

function tape(ctx, x, y, w, h, u, value, step, format, label, colour) {
  panel(ctx, x, y, w, h, 10 * u);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10 * u);
  ctx.clip();
  const pxPerUnit = (h * 0.62) / (step * 4);
  const base = Math.round(value / step) * step;
  for (let i = -6; i <= 6; i++) {
    const v = base + i * step;
    if (v < 0) continue;
    const ty = y + h / 2 - (v - value) * pxPerUnit;
    if (ty < y + 8 * u || ty > y + h - 8 * u) continue;
    ctx.strokeStyle = DIM;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x + w - 16 * u, ty);
    ctx.lineTo(x + w - 6 * u, ty);
    ctx.stroke();
    text(ctx, format(v), x + w - 22 * u, ty + 5 * u, 14.5 * u, DIM, 'right', 600);
  }
  ctx.restore();
  // Current value window.
  const wy = y + h / 2 - 19 * u;
  ctx.beginPath();
  ctx.roundRect(x - 4 * u, wy, w + 8 * u, 38 * u, 8 * u);
  ctx.fillStyle = 'rgba(7,13,23,0.92)';
  ctx.fill();
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  text(ctx, format(Math.round(value)), x + w / 2, wy + 27 * u, 23 * u, colour, 'center', 800);
  text(ctx, label, x + w / 2, y - 9 * u, 13 * u, DIM, 'center', 800);
}

function drawSpeedTape(ctx, state, view, u) {
  const p = state.plane;
  const knots = p.speed * 1.944;
  const x = 22 * u;
  const y = view.h * 0.29;
  const h = view.h * 0.35;
  tape(ctx, x, y, 86 * u, h, u, knots, 20, (v) => String(v), 'KNOTS', knots < 62 ? '#ff6b57' : INK);
  // Throttle lever beside the tape.
  const tx = x + 100 * u;
  panel(ctx, tx, y, 30 * u, h, 9 * u);
  const fillH = h * p.throttle;
  ctx.fillStyle = p.fuel > 0 ? '#ffb45e' : '#5a6672';
  ctx.beginPath();
  ctx.roundRect(tx + 5 * u, y + h - fillH + 4 * u, 20 * u, Math.max(8 * u, fillH - 8 * u), 6 * u);
  ctx.fill();
  text(ctx, 'THR', tx + 15 * u, y - 9 * u, 13 * u, DIM, 'center', 800);
  text(ctx, `${Math.round(p.throttle * 100)}`, tx + 15 * u, y + h + 22 * u, 15 * u, INK, 'center', 700);
}

function drawAltitudeTape(ctx, state, view, u) {
  const p = state.plane;
  const altFt = Math.max(0, (p.y - RUNWAY.elevation) * 3.281);
  const w = 96 * u;
  const x = view.w - w - 22 * u;
  const y = view.h * 0.29;
  const h = view.h * 0.35;
  tape(ctx, x, y, w, h, u, altFt, 200, (v) => String(v), 'FEET AGL', INK);
  // Vertical speed needle under the tape.
  const vsi = clamp(p.vy * 196.85, -2000, 2000); // ft/min
  text(ctx, `${vsi >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(vsi / 50) * 50)} fpm`, x + w / 2, y + h + 26 * u, 15 * u, Math.abs(vsi) > 1200 ? '#ffb45e' : DIM, 'center', 700);
  // Radar altimeter callout when low.
  const agl = p.y - terrainHeight(p.x, p.z);
  if (agl < 130 && !p.onGround) {
    text(ctx, `RAD ALT ${Math.round(agl * 3.281)}`, x + w / 2, y - 34 * u, 15 * u, agl < 55 ? '#ff6b57' : '#ffb45e', 'center', 800);
  }
}

function drawAttitude(ctx, state, view, u) {
  const p = state.plane;
  const r = 58 * u;
  const cx = 92 * u;
  const cy = view.h - 104 * u;
  panel(ctx, cx - r - 12 * u, cy - r - 12 * u, (r + 12 * u) * 2, (r + 12 * u) * 2, 16 * u);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-p.roll);
  const pitchPx = p.pitch * r * 1.5;
  ctx.fillStyle = '#3d7dc4';
  ctx.fillRect(-r * 1.6, -r * 1.6 + pitchPx, r * 3.2, r * 1.6);
  ctx.fillStyle = '#8a6a45';
  ctx.fillRect(-r * 1.6, pitchPx, r * 3.2, r * 1.6);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-r * 1.6, pitchPx);
  ctx.lineTo(r * 1.6, pitchPx);
  ctx.stroke();
  for (const deg of [-20, -10, 10, 20]) {
    const ly = pitchPx - (deg * Math.PI / 180) * r * 1.5;
    ctx.beginPath();
    ctx.moveTo(-r * 0.28, ly);
    ctx.lineTo(r * 0.28, ly);
    ctx.stroke();
  }
  ctx.restore();
  // Fixed aircraft symbol and bank pointer.
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 3.4 * u;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.62, cy);
  ctx.lineTo(cx - r * 0.2, cy);
  ctx.lineTo(cx - r * 0.2, cy + r * 0.14);
  ctx.moveTo(cx + r * 0.62, cy);
  ctx.lineTo(cx + r * 0.2, cy);
  ctx.lineTo(cx + r * 0.2, cy + r * 0.14);
  ctx.stroke();
  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.arc(cx, cy, 3.4 * u, 0, Math.PI * 2);
  ctx.fill();
  const bankA = -Math.PI / 2 + p.roll;
  ctx.beginPath();
  ctx.moveTo(cx + Math.cos(bankA) * (r - 3 * u), cy + Math.sin(bankA) * (r - 3 * u));
  ctx.lineTo(cx + Math.cos(bankA - 0.09) * (r - 15 * u), cy + Math.sin(bankA - 0.09) * (r - 15 * u));
  ctx.lineTo(cx + Math.cos(bankA + 0.09) * (r - 15 * u), cy + Math.sin(bankA + 0.09) * (r - 15 * u));
  ctx.closePath();
  ctx.fill();
  text(ctx, 'ATTITUDE', cx, cy + r + 30 * u, 12.5 * u, DIM, 'center', 800);
}

function drawMinimap(ctx, state, view, u) {
  const r = 78 * u;
  const cx = view.w - r - 26 * u;
  const cy = view.h - r - 44 * u;
  panel(ctx, cx - r - 10 * u, cy - r - 10 * u, (r + 10 * u) * 2, (r + 10 * u) * 2, 16 * u);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = 'rgba(20,44,38,0.9)';
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  const range = 3400;
  const scale = r / range;
  const toMap = (x, z) => [cx + (x - state.plane.x) * scale, cy + (z - state.plane.z) * scale];
  // River.
  ctx.strokeStyle = 'rgba(90,170,230,0.85)';
  ctx.lineWidth = 3.4 * u;
  ctx.beginPath();
  for (let z = -4200; z <= 4200; z += 220) {
    const [mx, my] = toMap(riverX(z), z);
    if (z === -4200) ctx.moveTo(mx, my); else ctx.lineTo(mx, my);
  }
  ctx.stroke();
  // Hill shading dots.
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  for (let gx = -6; gx <= 6; gx++) {
    for (let gz = -6; gz <= 6; gz++) {
      const wx = state.plane.x + gx * 620;
      const wz = state.plane.z + gz * 620;
      if (terrainHeight(wx, wz) > 300) {
        const [mx, my] = toMap(wx, wz);
        ctx.beginPath();
        ctx.arc(mx, my, 7 * u, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  // Runway.
  const [rx0, ry0] = toMap(RUNWAY.x, RUNWAY.zSouth);
  const [rx1, ry1] = toMap(RUNWAY.x, RUNWAY.zNorth);
  ctx.strokeStyle = '#e8eef4';
  ctx.lineWidth = 4.4 * u;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(rx0, ry0);
  ctx.lineTo(rx1, ry1);
  ctx.stroke();
  // Rings.
  state.rings.forEach((ring, i) => {
    const [mx, my] = toMap(ring.x, ring.z);
    ctx.beginPath();
    ctx.arc(mx, my, (i === state.nextRing ? 7 : 5) * u, 0, Math.PI * 2);
    ctx.fillStyle = ring.done ? TEAL : i === state.nextRing ? GOLD : 'rgba(127,212,255,0.8)';
    ctx.fill();
  });
  ctx.restore();
  // Aircraft arrow, north-up.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(state.plane.heading);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = 'rgba(9,17,29,0.8)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, -13 * u);
  ctx.lineTo(8 * u, 10 * u);
  ctx.lineTo(0, 5 * u);
  ctx.lineTo(-8 * u, 10 * u);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  text(ctx, 'N', cx, cy - r - 16 * u, 14 * u, GOLD, 'center', 800);
  text(ctx, 'VALE MAP', cx, cy + r + 30 * u, 12.5 * u, DIM, 'center', 800);
}

function drawTargetArrow(ctx, state, view, u) {
  const ring = state.rings[state.nextRing];
  const target = ring ?? (state.mission.requireLanding ? { x: RUNWAY.x, z: RUNWAY.zSouth - 200, y: RUNWAY.elevation } : null);
  if (!target) return;
  const { relative, distance } = bearingTo(state, target.x, target.z);
  const cx = view.w / 2;
  const cy = view.h * 0.40;
  // Flight-path reticle.
  ctx.strokeStyle = 'rgba(234,243,251,0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 15 * u, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - 30 * u, cy);
  ctx.lineTo(cx - 15 * u, cy);
  ctx.moveTo(cx + 15 * u, cy);
  ctx.lineTo(cx + 30 * u, cy);
  ctx.moveTo(cx, cy - 15 * u);
  ctx.lineTo(cx, cy - 26 * u);
  ctx.stroke();
  // Bearing arrow around the reticle.
  const ax = cx + Math.sin(relative) * 58 * u;
  const ay = cy - Math.cos(relative) * 58 * u;
  ctx.save();
  ctx.translate(ax, ay);
  ctx.rotate(relative);
  ctx.fillStyle = ring ? GOLD : TEAL;
  ctx.beginPath();
  ctx.moveTo(0, -13 * u);
  ctx.lineTo(8.5 * u, 9 * u);
  ctx.lineTo(0, 4 * u);
  ctx.lineTo(-8.5 * u, 9 * u);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  const label = ring ? `GATE ${state.nextRing + 1}` : 'RUNWAY 09';
  text(ctx, `${label} · ${(distance / 1000).toFixed(1)} km`, cx, cy + 92 * u, 16.5 * u, ring ? GOLD : TEAL, 'center', 800);
}

function drawMessages(ctx, state, view, u) {
  const fresh = state.messages.filter((m) => state.time - m.born < 3.4);
  fresh.forEach((m, i) => {
    const age = state.time - m.born;
    const alpha = clamp(1 - Math.max(0, age - 2.6) / 0.8, 0, 1);
    const y = view.h * 0.185 + i * 34 * u;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `800 ${21 * u}px system-ui, sans-serif`;
    const wText = ctx.measureText(m.text).width;
    panel(ctx, view.w / 2 - wText / 2 - 18 * u, y - 25 * u, wText + 36 * u, 36 * u, 10 * u);
    const colour = m.kind === 'good' ? '#8ff0c8' : m.kind === 'warn' ? '#ffb45e' : INK;
    text(ctx, m.text, view.w / 2, y, 21 * u, colour, 'center', 800);
    ctx.restore();
  });
}

function drawWarnings(ctx, state, view, u) {
  const p = state.plane;
  const warnings = [];
  if (p.stalled) warnings.push(['STALL', '#ff6b57']);
  const agl = p.y - terrainHeight(p.x, p.z);
  if (!p.onGround && agl < 62 && p.vy < -4) warnings.push(['PULL UP', '#ff6b57']);
  if (p.fuel < 12 && p.fuel > 0) warnings.push(['LOW FUEL', '#ffb45e']);
  warnings.forEach(([label, colour], i) => {
    if (Math.sin(state.time * 7 + i) < -0.35) return; // blink
    const y = view.h * 0.60 + i * 46 * u;
    ctx.save();
    ctx.font = `900 ${30 * u}px system-ui, sans-serif`;
    const wText = ctx.measureText(label).width;
    ctx.beginPath();
    ctx.roundRect(view.w / 2 - wText / 2 - 22 * u, y - 34 * u, wText + 44 * u, 46 * u, 9 * u);
    ctx.fillStyle = 'rgba(70,12,8,0.72)';
    ctx.fill();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    text(ctx, label, view.w / 2, y, 30 * u, colour, 'center', 900);
    ctx.restore();
  });
}

function drawTouchControls(ctx, state, view, u) {
  const stick = view.touch.stick;
  const baseX = 120 * u;
  const baseY = view.h - 250 * u;
  ctx.save();
  ctx.globalAlpha = 0.75;
  ctx.beginPath();
  ctx.arc(baseX, baseY, 62 * u, 0, Math.PI * 2);
  ctx.fillStyle = PANEL;
  ctx.fill();
  ctx.strokeStyle = PANEL_EDGE;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(baseX + (stick?.dx ?? 0) * 40 * u, baseY + (stick?.dy ?? 0) * 40 * u, 26 * u, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(234,243,251,0.85)';
  ctx.fill();
  text(ctx, 'STICK', baseX, baseY + 86 * u, 13 * u, DIM, 'center', 800);
  ctx.restore();
}

// ---------- screens ----------------------------------------------------------
export function drawMenu(ctx, state, view, selected, best) {
  const { w, h } = view;
  const u = h / 720;
  const grad = ctx.createLinearGradient(0, 0, w * 0.72, 0);
  grad.addColorStop(0, 'rgba(6,13,24,0.88)');
  grad.addColorStop(0.62, 'rgba(6,13,24,0.62)');
  grad.addColorStop(1, 'rgba(6,13,24,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const x = 54 * u;
  text(ctx, 'KESTREL VALE', x, 108 * u, 64 * u, '#ffffff', 'left', 900);
  text(ctx, 'R I N G   R U N N E R', x + 4 * u, 142 * u, 21 * u, GOLD, 'left', 800);
  text(ctx, `Fly the ${PLANE.name} through the gates of the vale —`, x, 176 * u, 18.5 * u, INK);
  text(ctx, 'mind the fuel, the hull, and the hilltops.', x, 201 * u, 18.5 * u, INK);

  MISSIONS.forEach((mission, i) => {
    const y = 224 * u + i * 88 * u;
    const cardW = Math.min(560 * u, w * 0.52);
    const active = i === selected;
    ctx.beginPath();
    ctx.roundRect(x, y, cardW, 80 * u, 14 * u);
    ctx.fillStyle = active ? 'rgba(255,215,106,0.16)' : 'rgba(9,17,29,0.58)';
    ctx.fill();
    ctx.strokeStyle = active ? GOLD : PANEL_EDGE;
    ctx.lineWidth = active ? 2.4 : 1.2;
    ctx.stroke();
    text(ctx, mission.name, x + 20 * u, y + 32 * u, 21 * u, active ? GOLD : INK, 'left', 800);
    const meta = `${mission.rings} rings · ${mission.requireLanding ? 'landing finish' : 'air finish'} · par ${formatTime(mission.parSeconds)}`;
    text(ctx, meta, x + cardW - 20 * u, y + 32 * u, 15.5 * u, DIM, 'right', 700);
    wrapText(ctx, mission.brief, x + 20 * u, y + 57 * u, cardW - 40 * u, 16 * u, DIM);
    if (best[mission.id]) {
      text(ctx, `BEST ${best[mission.id].toLocaleString('en-US')}`, x + cardW - 20 * u, y + 60 * u, 14 * u, TEAL, 'right', 800);
    }
  });

  const footY = h - 118 * u;
  text(ctx, 'Click a sortie or press 1–4, then Enter to fly', x, footY, 19 * u, '#ffffff', 'left', 800);
  const controlsLine = CONTROLS.slice(0, 5).map(([k, v]) => `${k} ${v}`).join('   ·   ');
  text(ctx, controlsLine, x, footY + 32 * u, 15.5 * u, DIM);
  text(ctx, CONTROLS.slice(5).map(([k, v]) => `${k} ${v}`).join('   ·   '), x, footY + 58 * u, 15.5 * u, DIM);
}

function wrapText(ctx, str, x, y, maxWidth, size, colour) {
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  const words = str.split(' ');
  let line = '';
  let ly = y;
  for (const word of words) {
    const trial = line ? `${line} ${word}` : word;
    if (ctx.measureText(trial).width > maxWidth && line) {
      text(ctx, line, x, ly, size, colour);
      line = word;
      ly += size * 1.25;
    } else line = trial;
  }
  if (line) text(ctx, line, x, ly, size, colour);
}

export function drawPause(ctx, view) {
  const { w, h } = view;
  const u = h / 720;
  ctx.fillStyle = 'rgba(5,10,18,0.55)';
  ctx.fillRect(0, 0, w, h);
  panel(ctx, w / 2 - 240 * u, h / 2 - 150 * u, 480 * u, 300 * u, 18 * u);
  text(ctx, 'PAUSED', w / 2, h / 2 - 92 * u, 42 * u, '#ffffff', 'center', 900);
  CONTROLS.forEach(([k, v], i) => {
    const y = h / 2 - 48 * u + i * 27 * u;
    if (i > 6) return;
    text(ctx, k, w / 2 - 34 * u, y, 17 * u, GOLD, 'right', 800);
    text(ctx, v, w / 2 - 16 * u, y, 17 * u, INK, 'left', 600);
  });
  text(ctx, 'P to resume · R to restart · Esc for menu', w / 2, h / 2 + 128 * u, 16.5 * u, DIM, 'center', 700);
}

export function drawDebrief(ctx, state, view, best) {
  const { w, h } = view;
  const u = h / 720;
  ctx.fillStyle = 'rgba(5,10,18,0.5)';
  ctx.fillRect(0, 0, w, h);
  const crashed = state.finished === 'crashed';
  const cardW = 560 * u;
  const cardH = 470 * u;
  const x = w / 2 - cardW / 2;
  const y = h / 2 - cardH / 2;
  panel(ctx, x, y, cardW, cardH, 20 * u);
  const title = crashed ? 'THE VALE WINS THIS ONE' : state.finished === 'landed' ? 'SORTIE COMPLETE — DOWN SAFE' : 'SORTIE COMPLETE';
  text(ctx, title, w / 2, y + 58 * u, crashed ? 32 * u : 30 * u, crashed ? '#ff8a76' : '#ffffff', 'center', 900);
  text(ctx, state.mission.name, w / 2, y + 90 * u, 18 * u, GOLD, 'center', 800);

  const rows = [
    ['Rings', `${state.ringHits} / ${state.rings.length}`],
    ['Centre bonus', `+${state.centreBonus}`],
    ['Time', `${formatTime(state.elapsed)}  (par ${formatTime(state.mission.parSeconds)})`],
    ['Fuel remaining', `${Math.round(state.plane.fuel)}`],
    ['Hull', `${Math.round(state.plane.hull)}%`],
  ];
  if (state.landingQuality) rows.push(['Landing', state.landingQuality]);
  if (state.bonuses) {
    rows.push(['Time bonus', `+${state.bonuses.timeBonus}`]);
    rows.push(['Fuel + hull bonus', `+${state.bonuses.fuelBonus + state.bonuses.hullBonus}`]);
  }
  rows.forEach(([k, v], i) => {
    const ry = y + 138 * u + i * 34 * u;
    text(ctx, k, x + 52 * u, ry, 18.5 * u, DIM, 'left', 600);
    text(ctx, v, x + cardW - 52 * u, ry, 18.5 * u, INK, 'right', 800);
  });

  const scoreY = y + cardH - 118 * u;
  text(ctx, 'SCORE', x + 52 * u, scoreY, 17 * u, DIM, 'left', 800);
  text(ctx, state.score.toLocaleString('en-US'), x + cardW - 52 * u, scoreY + 6 * u, 44 * u, GOLD, 'right', 900);
  if (!crashed) {
    ctx.beginPath();
    ctx.arc(x + 96 * u, scoreY - 8 * u, 34 * u, 0, Math.PI * 2);
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 3;
    ctx.stroke();
    text(ctx, gradeFor(state), x + 96 * u, scoreY + 8 * u, 42 * u, GOLD, 'center', 900);
  }
  if (best[state.mission.id]) {
    text(ctx, `Best on this sortie: ${best[state.mission.id].toLocaleString('en-US')}`, w / 2, y + cardH - 58 * u, 16 * u, TEAL, 'center', 700);
  }
  text(ctx, 'Enter — fly it again    ·    N — next sortie    ·    Esc — menu', w / 2, y + cardH - 26 * u, 16.5 * u, DIM, 'center', 700);
}

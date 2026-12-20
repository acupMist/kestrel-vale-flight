// Kestrel Vale — Ring Runner. Main loop and screen state machine:
// menu (with a scenic autopilot circuit behind it), flying, paused and
// the debrief. Fixed-step simulation keeps the flight model identical
// at any refresh rate.

import { MISSIONS } from './config.js';
import { createSortie, reposition, say, stepFlight } from './flight.js';
import { drawDebrief, drawHud, drawMenu, drawPause } from './hud.js';
import { Input } from './input.js';
import { FlightAudio } from './audio.js';
import { drawScene } from './render.js';
import { RUNWAY, terrainHeight } from './world.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusLine = document.getElementById('status');
const audio = new FlightAudio();

const view = { w: 1280, h: 720, camMode: 'chase', touch: null };
let mode = 'menu'; // menu | flying | paused | debrief
let selected = 0;
let state = createSortie(MISSIONS[0], 0);
let best = loadBest();
let menuClock = 0;

function loadBest() {
  try {
    return JSON.parse(window.localStorage.getItem('kestrel-vale-best') ?? '{}');
  } catch {
    return {};
  }
}

function saveBest() {
  try {
    window.localStorage.setItem('kestrel-vale-best', JSON.stringify(best));
  } catch {
    // Private browsing and friends: best scores simply do not persist.
  }
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  view.w = window.innerWidth;
  view.h = window.innerHeight;
  canvas.width = Math.round(view.w * dpr);
  canvas.height = Math.round(view.h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

function startSortie(index) {
  selected = ((index % MISSIONS.length) + MISSIONS.length) % MISSIONS.length;
  state = createSortie(MISSIONS[selected], selected);
  mode = 'flying';
  view.camMode = 'chase';
  say(state, `${MISSIONS[selected].name} — good hunting`, 'info');
  statusLine.textContent = `${MISSIONS[selected].name}. ${MISSIONS[selected].brief}`;
  audio.ensure();
  audio.play('click');
}

function toMenu() {
  mode = 'menu';
  state = createSortie(MISSIONS[selected], selected);
}

const input = new Input(canvas, (key) => {
  audio.ensure();
  if (mode === 'menu') {
    if (key >= '1' && key <= '4') {
      selected = Number(key) - 1;
      state = createSortie(MISSIONS[selected], selected);
      audio.play('click');
    } else if (key === 'enter' || key === ' ') {
      startSortie(selected);
    } else if (key === 'pointer') {
      handleMenuClick();
    }
    return;
  }
  if (key === 'm') {
    audio.setMuted(!audio.muted);
    say(state, audio.muted ? 'Sound off' : 'Sound on', 'info');
    return;
  }
  if (mode === 'flying') {
    if (key === 'p' || key === 'escape') mode = 'paused';
    else if (key === 'c') view.camMode = view.camMode === 'chase' ? 'cockpit' : 'chase';
    else if (key === 'r') startSortie(selected);
    else if (key === 't') { if (reposition(state)) audio.play('click'); }
  } else if (mode === 'paused') {
    if (key === 'p' || key === 'enter') mode = 'flying';
    else if (key === 'r') startSortie(selected);
    else if (key === 'escape') toMenu();
  } else if (mode === 'debrief') {
    if (key === 'enter' || key === 'r') startSortie(selected);
    else if (key === 'n') startSortie(selected + 1);
    else if (key === 'escape') toMenu();
  }
});

let lastPointer = { x: 0, y: 0 };
canvas.addEventListener('pointerdown', (e) => {
  lastPointer = { x: e.clientX, y: e.clientY };
});

function handleMenuClick() {
  const u = view.h / 720;
  for (let i = 0; i < MISSIONS.length; i++) {
    const y = 224 * u + i * 88 * u;
    const cardW = Math.min(560 * u, view.w * 0.52);
    if (lastPointer.x >= 54 * u && lastPointer.x <= 54 * u + cardW &&
        lastPointer.y >= y && lastPointer.y <= y + 80 * u) {
      if (selected === i) startSortie(i);
      else {
        selected = i;
        state = createSortie(MISSIONS[i], i);
        audio.play('click');
      }
      return;
    }
  }
}

// Scenic autopilot for the menu backdrop: a lazy banked circuit over the
// river so the title screen already shows the vale at its best.
function stepMenu(dt) {
  menuClock += dt;
  const p = state.plane;
  const t = menuClock * 0.045;
  const cx = 500;
  const cz = -300;
  const radius = 1750;
  p.x = cx + Math.sin(t) * radius;
  p.z = cz + Math.cos(t) * radius;
  p.y = Math.max(330 + Math.sin(menuClock * 0.11) * 46, terrainHeight(p.x, p.z) + 190);
  p.heading = Math.atan2(Math.cos(t), Math.sin(t)) + Math.PI;
  p.roll = -0.42 + Math.sin(menuClock * 0.23) * 0.08;
  p.pitch = Math.cos(menuClock * 0.11) * 0.045;
  p.speed = 66;
  p.throttle = 0.66;
  state.time += dt;
}

const STEP = 1 / 120;
let accumulator = 0;
let lastTimestamp = performance.now();

function frame(now) {
  requestAnimationFrame(frame);
  const frameDt = Math.min(0.1, (now - lastTimestamp) / 1000);
  lastTimestamp = now;
  view.touch = input.touch;

  if (mode === 'menu') {
    stepMenu(frameDt);
    drawScene(ctx, state, view);
    drawMenu(ctx, state, view, selected, best);
    audio.update(state.plane, false);
    return;
  }

  if (mode === 'flying') {
    accumulator += frameDt;
    const demand = input.read();
    state.inputRoll = demand.roll;
    const events = [];
    while (accumulator >= STEP) {
      stepFlight(state, demand, STEP, events);
      accumulator -= STEP;
      if (state.finished) break;
    }
    for (const event of events) audio.play(event);
    audio.update(state.plane, true);
    if (state.finished) {
      mode = 'debrief';
      const id = state.mission.id;
      if (!best[id] || state.score > best[id]) {
        best[id] = state.score;
        saveBest();
      }
      statusLine.textContent = `Sortie finished. Score ${state.score}.`;
    }
  }

  drawScene(ctx, state, view);
  drawHud(ctx, state, view);
  if (mode === 'paused') drawPause(ctx, view);
  if (mode === 'debrief') drawDebrief(ctx, state, view, best);
}

// ---------- deterministic screenshot scenes ---------------------------------
// ?shot=cover|rings|landing|night poses the aircraft, flies a fixed
// number of simulation steps and then holds the frame, so the four
// screenshots in the repository are exact renders of this code.
const SHOTS = {
  cover: { mission: 0, camMode: 'chase', steps: 210, pose: 'banked' },
  rings: { mission: 1, camMode: 'chase', steps: 150, pose: 'canyon' },
  landing: { mission: 2, camMode: 'chase', steps: 70, pose: 'final' },
  night: { mission: 3, camMode: 'cockpit', steps: 180, pose: 'night' },
};

function setupShot(name) {
  const shot = SHOTS[name];
  if (!shot) return false;
  selected = shot.mission;
  state = createSortie(MISSIONS[selected], selected);
  mode = 'flying';
  view.camMode = shot.camMode;
  const p = state.plane;
  const ring = state.rings[0];
  if (shot.pose === 'banked') {
    // Banking toward the first dawn gate with the river below.
    p.x = ring.x - ring.nx * 430 - 90;
    p.z = ring.z - ring.nz * 430;
    p.y = ring.y + 14;
    p.heading = ring.heading + 0.16;
    p.roll = 0.46;
    p.pitch = 0.03;
    p.speed = 71;
    p.throttle = 0.78;
    state.score = 0;
  } else if (shot.pose === 'canyon') {
    const gate = state.rings[2];
    state.nextRing = 2;
    state.rings[0].done = true;
    state.rings[1].done = true;
    state.ringHits = 2;
    state.score = 1540;
    p.x = gate.x - gate.nx * 380 + 60;
    p.z = gate.z - gate.nz * 380;
    p.y = gate.y + 6;
    p.heading = gate.heading - 0.1;
    p.roll = -0.3;
    p.pitch = -0.02;
    p.speed = 83;
    p.throttle = 0.88;
  } else if (shot.pose === 'final') {
    state.rings.forEach((r) => { r.done = true; });
    state.nextRing = state.rings.length;
    state.ringHits = state.rings.length;
    state.score = 6120;
    p.x = -10;
    p.z = RUNWAY.zSouth + 560;
    p.y = RUNWAY.elevation + 74;
    p.heading = 0.015;
    p.roll = 0.05;
    p.pitch = -0.055;
    p.speed = 47;
    p.throttle = 0.34;
    p.fuel = 21;
  } else if (shot.pose === 'night') {
    const gate = state.rings[1];
    state.nextRing = 1;
    state.rings[0].done = true;
    state.ringHits = 1;
    state.score = 760;
    p.x = gate.x - gate.nx * 520;
    p.z = gate.z - gate.nz * 520;
    p.y = gate.y + 10;
    p.heading = gate.heading;
    p.roll = 0.14;
    p.pitch = 0.01;
    p.speed = 68;
    p.throttle = 0.72;
  }
  state.elapsed = 47;
  // Fly the pose forward in fixed steps so contrails and particles exist,
  // holding the posed attitude the way a pilot's hands would.
  const hold = { pitch: p.pitch / 0.62, roll: p.roll / 1.02, throttleDelta: 0 };
  const events = [];
  for (let i = 0; i < shot.steps; i++) stepFlight(state, hold, STEP, events);
  state.messages.length = 0;
  return true;
}

const shotName = new URLSearchParams(window.location.search).get('shot');
if (shotName && setupShot(shotName)) {
  // One still frame, redrawn identically; no clock reaches the scene.
  const still = () => {
    drawScene(ctx, state, view);
    drawHud(ctx, state, view);
  };
  still();
  window.addEventListener('resize', still);
} else {
  requestAnimationFrame(frame);
}

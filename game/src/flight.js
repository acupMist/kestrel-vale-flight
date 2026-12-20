// Flight model and sortie rules. Arcade-honest: throttle, pitch and bank
// interact the way a pilot expects (climbing bleeds speed, bank turns the
// nose, slow flight stalls), but every number is tuned for a keyboard.

import { PLANE, WORLD } from './config.js';
import { angleDelta, clamp } from './random.js';
import { RUNWAY, buildRoute, buildScenery, onRunway, terrainHeight } from './world.js';

export function createSortie(mission, missionIndex) {
  const rings = buildRoute(mission);
  return {
    mission,
    missionIndex,
    rings,
    scenery: buildScenery(mission.seed),
    nextRing: 0,
    plane: {
      x: 0, y: 265, z: 1750,
      heading: 0, pitch: 0.02, roll: 0,
      speed: PLANE.cruiseSpeed, throttle: 0.68,
      fuel: mission.fuel, hull: 100,
      vy: 0, stalled: false, onGround: false, gearDown: true,
    },
    score: 0,
    ringHits: 0,
    centreBonus: 0,
    elapsed: 0,
    time: 0,
    windPhase: mission.seed % 10,
    messages: [],
    particles: [],
    contrail: { left: [], right: [] },
    finished: null, // 'landed' | 'complete' | 'crashed'
    landingQuality: null,
    shake: 0,
    flash: 0,
    warnedFuel: false,
    repositions: 0,
  };
}

export function say(state, text, kind = 'info') {
  state.messages.push({ text, kind, born: state.time });
  if (state.messages.length > 4) state.messages.shift();
}

// One fixed step. `input` is {pitch, roll, throttleDelta} in [-1, 1];
// `events` collects things the audio and HUD layers react to.
export function stepFlight(state, input, dt, events) {
  const p = state.plane;
  const mission = state.mission;
  state.time += dt;
  if (state.finished) {
    updateParticles(state, dt);
    return;
  }
  state.elapsed += dt;

  // --- controls ---------------------------------------------------------
  const targetRoll = input.roll * PLANE.maxRoll;
  p.roll += clamp(targetRoll - p.roll, -dt * 2.6, dt * 2.6);
  const targetPitch = clamp(input.pitch, -1, 1) * PLANE.maxPitch;
  p.pitch += clamp(targetPitch - p.pitch, -dt * 1.9, dt * 1.9);
  p.throttle = clamp(p.throttle + input.throttleDelta * dt * 0.85, 0, 1);

  // --- aerodynamics -----------------------------------------------------
  p.stalled = p.speed < PLANE.stallSpeed && !p.onGround;
  if (p.stalled) {
    p.pitch += clamp(-0.34 - p.pitch, -dt * 1.4, dt * 1.4); // nose drops
    state.shake = Math.min(1, state.shake + dt * 3);
    if (!state.stallWarned) { events.push('stall'); state.stallWarned = true; }
  } else {
    state.stallWarned = false;
    state.shake = Math.max(0, state.shake - dt * 2.2);
  }
  const engine = p.fuel > 0 ? p.throttle : 0;
  const thrust = engine * 17 * (1 - p.speed / 165);
  const drag = 0.00155 * p.speed * p.speed + Math.abs(p.roll) * 1.1;
  const gravityAlongPath = -9.81 * Math.sin(p.pitch) * 1.35;
  p.speed = clamp(p.speed + (thrust - drag + gravityAlongPath) * dt, p.onGround ? 0 : 9, PLANE.maxSpeed);

  const turnRate = (Math.sin(p.roll) * 9.81 * 2.35) / Math.max(p.speed, 34);
  p.heading += turnRate * dt;

  const liftSink = p.stalled ? (PLANE.stallSpeed - p.speed) * 0.55 : 0;
  p.vy = Math.sin(p.pitch) * p.speed - liftSink;
  const horizontal = Math.cos(p.pitch) * p.speed;
  const windX = Math.sin(state.time / 17 + state.windPhase) * mission.wind;
  const prev = { x: p.x, y: p.y, z: p.z };
  p.x += (Math.sin(p.heading) * horizontal + windX) * dt;
  p.z -= Math.cos(p.heading) * horizontal * dt;
  p.y += p.vy * dt;
  if (p.y > WORLD.ceiling) { p.y = WORLD.ceiling; p.pitch = Math.min(p.pitch, 0); }

  // --- fuel -------------------------------------------------------------
  p.fuel = Math.max(0, p.fuel - dt * (0.09 + engine * 0.4));
  if (p.fuel < 18 && !state.warnedFuel) {
    state.warnedFuel = true;
    say(state, 'LOW FUEL — plan the landing', 'warn');
    events.push('warn');
  }
  if (p.fuel === 0 && !state.fuelOut) {
    state.fuelOut = true;
    say(state, 'ENGINE OUT — glide her in', 'warn');
    events.push('warn');
  }

  checkRing(state, prev, events);
  checkGround(state, events);
  updateParticles(state, dt);
  updateContrail(state, dt);

  const distOrigin = Math.hypot(p.x, p.z);
  if (distOrigin > WORLD.radius && !state.boundaryWarned) {
    state.boundaryWarned = true;
    say(state, 'Edge of the vale — turn back', 'warn');
  } else if (distOrigin < WORLD.radius - 500) {
    state.boundaryWarned = false;
  }
}

function checkRing(state, prev, events) {
  const ring = state.rings[state.nextRing];
  if (!ring) return;
  const p = state.plane;
  const before = (prev.x - ring.x) * ring.nx + (prev.z - ring.z) * ring.nz;
  const after = (p.x - ring.x) * ring.nx + (p.z - ring.z) * ring.nz;
  if (before === 0 || Math.sign(before) === Math.sign(after)) return;
  // Interpolate the crossing point and measure it against the ring centre.
  const t = before / (before - after);
  const cx = prev.x + (p.x - prev.x) * t;
  const cy = prev.y + (p.y - prev.y) * t;
  const cz = prev.z + (p.z - prev.z) * t;
  const radial = Math.hypot(cx - ring.x, cy - ring.y, cz - ring.z);
  if (radial <= ring.radius) {
    const centre = Math.round(300 * (1 - radial / ring.radius));
    ring.done = true;
    state.nextRing += 1;
    state.ringHits += 1;
    state.centreBonus += centre;
    state.score += 500 + centre;
    state.flash = 1;
    burst(state, ring.x, ring.y, ring.z, '#ffd76a', 42);
    events.push('ring');
    if (state.nextRing >= state.rings.length) {
      if (state.mission.requireLanding) {
        say(state, `All rings clear — land on runway 09`, 'good');
      } else {
        finishSortie(state, 'complete', events);
      }
    } else {
      say(state, `Ring ${state.ringHits}/${state.rings.length}  +${500 + centre}`, 'good');
    }
  } else if (radial <= ring.radius * 1.7) {
    say(state, 'So close — that ring is still live', 'warn');
    events.push('miss');
  }
}

function checkGround(state, events) {
  const p = state.plane;
  const ground = terrainHeight(p.x, p.z);
  const gearHeight = 2.3;
  if (p.y > ground + gearHeight) {
    p.onGround = false;
    return;
  }
  const aligned = Math.abs(Math.sin(p.heading)) < 0.3;
  const gentle = p.vy > -6.5 && Math.abs(p.roll) < 0.3 && p.pitch > -0.16 && p.pitch < 0.22;
  if (onRunway(p.x, p.z, 9) && aligned && gentle && p.speed < 68) {
    // A landing. Roll out, bleed speed, and judge the touchdown once.
    if (!p.onGround) {
      const sink = Math.abs(Math.min(p.vy, 0));
      state.landingQuality = sink < 1.2 ? 'Greased it' : sink < 3 ? 'Firm and tidy' : 'Heavy arrival';
      const bonus = sink < 1.2 ? 900 : sink < 3 ? 600 : 300;
      state.score += bonus;
      say(state, `${state.landingQuality}  +${bonus}`, 'good');
      events.push('land');
      dust(state, p.x, ground + 1, p.z, 26);
    }
    p.onGround = true;
    p.y = ground + gearHeight;
    p.pitch += clamp(0 - p.pitch, -0.05, 0.05);
    p.roll += clamp(0 - p.roll, -0.06, 0.06);
    p.speed = Math.max(0, p.speed - dtBrake(state) * (p.throttle < 0.15 ? 11 : 5));
    if (p.speed < 7) {
      if (state.nextRing >= state.rings.length) finishSortie(state, 'landed', events);
      else if (!state.downSafeSaid) {
        state.downSafeSaid = true;
        say(state, 'Down safe — take off again for the rings', 'info');
      }
    }
    return;
  }
  // Anything else is an arrival the airframe objects to.
  const severity = Math.abs(Math.min(p.vy, 0)) * 9 + Math.max(0, p.speed - 46) * 1.6 + Math.abs(p.roll) * 40;
  p.hull = Math.max(0, p.hull - severity);
  p.y = ground + gearHeight;
  state.shake = 1;
  dust(state, p.x, ground + 2, p.z, 60);
  events.push('crash');
  if (p.hull <= 0 || p.vy < -13 || p.speed > 92) {
    finishSortie(state, 'crashed', events);
  } else {
    say(state, `Hard impact — hull ${Math.round(p.hull)}%`, 'warn');
    p.speed *= 0.35;
    p.pitch = Math.max(p.pitch, 0.08);
    p.y = ground + gearHeight + 6; // bounce clear so the pilot can recover
  }
}

let lastBrakeAt = 0;
function dtBrake(state) {
  const dt = Math.min(0.05, Math.max(0.001, state.time - lastBrakeAt));
  lastBrakeAt = state.time;
  return dt;
}

export function finishSortie(state, how, events) {
  if (state.finished) return;
  state.finished = how;
  const p = state.plane;
  if (how !== 'crashed') {
    const par = state.mission.parSeconds;
    const timeBonus = Math.max(0, Math.round((par - state.elapsed) * 6));
    const fuelBonus = Math.round(p.fuel * 4);
    const hullBonus = Math.round(p.hull * 3);
    state.score += timeBonus + fuelBonus + hullBonus;
    state.bonuses = { timeBonus, fuelBonus, hullBonus };
    events.push('finish');
  } else {
    events.push('crash');
  }
}

export function gradeFor(state) {
  const maxRings = state.rings.length * 800;
  const ratio = state.score / Math.max(1, maxRings + 1600);
  if (state.finished === 'crashed') return '—';
  if (ratio > 0.82) return 'S';
  if (ratio > 0.66) return 'A';
  if (ratio > 0.5) return 'B';
  if (ratio > 0.34) return 'C';
  return 'D';
}

// T key: put the aircraft back on a sane approach to the live ring.
export function reposition(state) {
  const ring = state.rings[state.nextRing];
  const p = state.plane;
  if (!ring || state.finished) return false;
  p.x = ring.x - ring.nx * 780;
  p.z = ring.z - ring.nz * 780;
  p.y = ring.y + 26;
  p.heading = ring.heading;
  p.pitch = 0;
  p.roll = 0;
  p.speed = PLANE.cruiseSpeed;
  p.throttle = 0.68;
  state.score = Math.max(0, state.score - 150);
  state.repositions += 1;
  say(state, 'Repositioned  −150', 'info');
  return true;
}

export function burst(state, x, y, z, colour, count) {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const speed = 9 + (i % 7) * 2.4;
    state.particles.push({
      x, y, z,
      vx: Math.cos(a) * speed, vy: Math.sin(a) * speed * 0.7, vz: Math.sin(a * 1.7) * speed * 0.5,
      life: 0, maxLife: 1.15, colour, size: 2.6,
    });
  }
}

export function dust(state, x, y, z, count) {
  for (let i = 0; i < count; i++) {
    const a = i * 2.39996; // golden angle spread, no RNG state to keep
    state.particles.push({
      x: x + Math.cos(a) * 4, y, z: z + Math.sin(a) * 4,
      vx: Math.cos(a) * (4 + (i % 5)), vy: 2.5 + (i % 4), vz: Math.sin(a) * (4 + (i % 5)),
      life: 0, maxLife: 1.6, colour: '#c9b18c', size: 4.5,
    });
  }
}

function updateParticles(state, dt) {
  const list = state.particles;
  for (let i = list.length - 1; i >= 0; i--) {
    const pt = list[i];
    pt.life += dt;
    if (pt.life >= pt.maxLife) { list.splice(i, 1); continue; }
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.z += pt.vz * dt;
    pt.vy -= dt * 3.2;
  }
  state.flash = Math.max(0, state.flash - dt * 2.4);
}

function updateContrail(state, dt) {
  const p = state.plane;
  const rightX = Math.cos(p.heading);
  const rightZ = Math.sin(p.heading);
  for (const [key, side] of [['left', -1], ['right', 1]]) {
    const trail = state.contrail[key];
    if (p.speed > 52 && !p.onGround) {
      trail.push({
        x: p.x + rightX * side * 8.6,
        y: p.y - 0.4,
        z: p.z + rightZ * side * 8.6,
        life: 0,
      });
    }
    for (let i = trail.length - 1; i >= 0; i--) {
      trail[i].life += dt;
      if (trail[i].life > 2.6) trail.splice(i, 1);
    }
    if (trail.length > 130) trail.splice(0, trail.length - 130);
  }
}

// Bearing and distance from the aircraft to a world point, for the HUD
// target arrow and the minimap.
export function bearingTo(state, x, z) {
  const p = state.plane;
  const dx = x - p.x;
  const dz = z - p.z;
  const bearing = Math.atan2(dx, -dz);
  return { bearing, relative: angleDelta(bearing, p.heading), distance: Math.hypot(dx, dz) };
}

export { RUNWAY };

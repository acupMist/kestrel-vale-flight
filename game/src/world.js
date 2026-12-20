// The vale itself: one height function drives the rendered mesh, the
// collision test and the ring placement, so what you see is what you hit.
// North is -Z, east is +X, Y is up, all units are metres.

import { WORLD } from './config.js';
import { clamp, fbm, hash2, lerp, mulberry32, valueNoise } from './random.js';

export const RUNWAY = {
  x: 0,
  zNorth: -430, // far end when landing on 09 (heading north)
  zSouth: 430, // threshold of runway 09
  width: 38,
  elevation: WORLD.fieldElevation,
};

// The river bends through the valley east of the airfield.
export function riverX(z) {
  return 780 + Math.sin(z / 1050) * 420 + Math.sin(z / 380) * 90;
}

function distanceToRunway(x, z) {
  const cz = clamp(z, RUNWAY.zNorth, RUNWAY.zSouth);
  const dx = x - RUNWAY.x;
  const dz = z - cz;
  return Math.hypot(dx, dz);
}

export function terrainHeight(x, z) {
  const distOrigin = Math.hypot(x, z);
  // A broad valley along the north-south axis, hills rising to either side
  // and closing in at the far north and south ends of the map.
  const sideMask = clamp((Math.abs(x) - 980) / 1750, 0, 1);
  const endMask = clamp((Math.abs(z) - 2600) / 1700, 0, 1);
  const mask = Math.max(sideMask, endMask * 0.85);
  const ridged = 1 - Math.abs(2 * fbm(x, z, 1500, 4, 17) - 1);
  let h = 30 + ridged * ridged * 430 * mask;
  h += fbm(x, z, 460, 3, 41) * 64 * (0.35 + mask);
  h += valueNoise(x, z, 130, 7) * 14;
  // The river carves its own channel down to near water level.
  const riverDist = Math.abs(x - riverX(z));
  if (riverDist < 240) {
    const t = clamp(riverDist / 240, 0, 1);
    h = lerp(9, h, t * t * (3 - 2 * t));
  }
  // The airfield plateau: flat ground around the strip and its apron.
  const fieldDist = distanceToRunway(x, z);
  if (fieldDist < 430) {
    const t = clamp((fieldDist - 150) / 280, 0, 1);
    h = lerp(RUNWAY.elevation, h, t * t * (3 - 2 * t));
  }
  // A gentle bowl at the world edge so the horizon always has hills.
  h += clamp((distOrigin - 4600) / 900, 0, 1) * 260;
  return h;
}

export function isWater(x, z, h) {
  return Math.abs(x - riverX(z)) < 52 && h < 16;
}

export function onRunway(x, z, margin = 0) {
  return (
    Math.abs(x - RUNWAY.x) <= RUNWAY.width / 2 + margin &&
    z >= RUNWAY.zNorth - margin &&
    z <= RUNWAY.zSouth + margin
  );
}

// Builds the ring route for a mission: legs of seeded length and turn,
// each ring hung clear of the terrain, and — for landing sorties — the
// route is steered back so the last ring lines up with the approach.
export function buildRoute(mission) {
  const rng = mulberry32(mission.seed);
  const rings = [];
  let x = 0;
  let z = 1150;
  let heading = 0; // north
  for (let i = 0; i < mission.rings; i++) {
    const last = i === mission.rings - 1;
    if (mission.requireLanding && i === mission.rings - 2) {
      // Downwind gate south-east of the field, setting up the approach.
      rings.push(makeRing(380, 288, 2050, -0.17, mission.ringRadius + 12, i));
      x = 380;
      z = 2050;
      heading = -0.17;
      continue;
    }
    if (mission.requireLanding && last) {
      // Final gate on the extended centreline, south of the threshold.
      rings.push(makeRing(0, RUNWAY.elevation + 92, 1280, 0, mission.ringRadius + 8, i));
      break;
    }
    heading += (rng() * 2 - 1) * mission.turn;
    // Keep the course inside the valley: bias back toward the middle.
    const distOrigin = Math.hypot(x, z);
    if (distOrigin > 2250 || Math.abs(x) > 1750) {
      const home = Math.atan2(-x, z); // heading that points back to origin
      heading += clamp(shortestTurn(heading, home), -0.7, 0.7);
    }
    const leg = lerp(mission.legLength[0], mission.legLength[1], rng());
    x += Math.sin(heading) * leg;
    z -= Math.cos(heading) * leg;
    x = clamp(x, -2550, 2550);
    z = clamp(z, -3200, 3000);
    const wanted = lerp(mission.cruiseAlt[0], mission.cruiseAlt[1], rng());
    const y = Math.max(wanted, terrainHeight(x, z) + 165);
    rings.push(makeRing(x, y, z, heading, mission.ringRadius, i));
  }
  return rings;
}

function shortestTurn(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function makeRing(x, y, z, heading, radius, index) {
  return {
    x, y, z, radius, index,
    // Unit normal of the ring plane, pointing along the direction of travel.
    nx: Math.sin(heading),
    nz: -Math.cos(heading),
    heading,
    done: false,
    pulse: index * 0.7,
  };
}

// Deterministic scenery: pines on the slopes, a village by the river and
// hangars beside the strip. Positions are generated once per mission.
export function buildScenery(seed) {
  const rng = mulberry32(seed ^ 0x5eed);
  const trees = [];
  for (let i = 0; i < 2600 && trees.length < 1150; i++) {
    const x = (rng() * 2 - 1) * 4700;
    const z = (rng() * 2 - 1) * 4700;
    const h = terrainHeight(x, z);
    if (h < 18 || h > 330) continue;
    if (distanceToRunway(x, z) < 300) continue;
    if (Math.abs(x - riverX(z)) < 85) continue;
    const slope = Math.abs(terrainHeight(x + 26, z) - h) + Math.abs(terrainHeight(x, z + 26) - h);
    if (slope > 30) continue;
    trees.push({ x, z, y: h, size: 13 + rng() * 13, tone: rng() });
  }
  const houses = [];
  // Village on the west bank of the river, south-east of the field.
  for (let i = 0; i < 26; i++) {
    const z = 500 + rng() * 900;
    const x = riverX(z) - 190 - rng() * 260;
    houses.push({ x, z, y: terrainHeight(x, z), w: 16 + rng() * 14, d: 13 + rng() * 10, hgt: 8 + rng() * 6, tone: rng(), roof: rng() });
  }
  // Farmsteads scattered on the valley floor.
  for (let i = 0; i < 16; i++) {
    const x = -1500 + rng() * 1300;
    const z = -2400 + rng() * 4200;
    if (distanceToRunway(x, z) < 420) continue;
    houses.push({ x, z, y: terrainHeight(x, z), w: 15 + rng() * 12, d: 12 + rng() * 9, hgt: 7 + rng() * 5, tone: rng(), roof: rng() });
  }
  // Hangars and a small tower east of the runway.
  const hangars = [
    { x: 150, z: 120, y: RUNWAY.elevation, w: 64, d: 44, hgt: 17, tone: 0.2, roof: 0.1, hangar: true },
    { x: 158, z: 20, y: RUNWAY.elevation, w: 52, d: 38, hgt: 15, tone: 0.55, roof: 0.4, hangar: true },
    { x: 132, z: -110, y: RUNWAY.elevation, w: 20, d: 20, hgt: 34, tone: 0.8, roof: 0.2, tower: true },
    { x: -140, z: 300, y: RUNWAY.elevation, w: 30, d: 22, hgt: 10, tone: 0.35, roof: 0.7 },
  ];
  const clouds = [];
  for (let i = 0; i < 64; i++) {
    clouds.push({
      x: (rng() * 2 - 1) * 5200,
      z: (rng() * 2 - 1) * 5200,
      y: 660 + rng() * 380,
      size: 120 + rng() * 230,
      tone: rng(),
    });
  }
  return { trees, houses: houses.concat(hangars), clouds };
}

// Patchwork fields on the valley floor: a per-cell tint the renderer uses
// to break up the grass into farmland.
export function fieldTint(x, z) {
  return hash2(Math.floor(x / 260), Math.floor(z / 260), 99);
}

// Chase-view renderer on a plain 2D canvas. The terrain is a projected
// heightfield mesh, everything else is projected billboards and polygons,
// and the aircraft is a hand-drawn vector sprite — no images, no network,
// and the same code path renders the game and its screenshots.

import { clamp, hash2, lerp } from './random.js';
import { RUNWAY, fieldTint, isWater, riverX, terrainHeight } from './world.js';

// ---------- colour helpers -------------------------------------------------
const rgbCache = new Map();
export function rgb(hex) {
  let c = rgbCache.get(hex);
  if (!c) {
    c = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    rgbCache.set(hex, c);
  }
  return c;
}
export function mix(a, b, t) {
  const ca = rgb(a);
  const cb = rgb(b);
  return `rgb(${Math.round(lerp(ca[0], cb[0], t))},${Math.round(lerp(ca[1], cb[1], t))},${Math.round(lerp(ca[2], cb[2], t))})`;
}
function shade(hex, f) {
  const c = rgb(hex);
  return `rgb(${clamp(Math.round(c[0] * f), 0, 255)},${clamp(Math.round(c[1] * f), 0, 255)},${clamp(Math.round(c[2] * f), 0, 255)})`;
}

// ---------- camera ---------------------------------------------------------
export function makeCamera(state, view) {
  const p = state.plane;
  const fwdX = Math.sin(p.heading);
  const fwdZ = -Math.cos(p.heading);
  let cam;
  if (view.camMode === 'cockpit') {
    cam = {
      x: p.x + fwdX * 3, y: p.y + 2.1, z: p.z + fwdZ * 3,
      heading: p.heading, pitch: p.pitch - 0.015, roll: p.roll,
    };
  } else {
    const back = 31;
    cam = {
      x: p.x - fwdX * back, y: p.y + 9.5 - p.pitch * 7, z: p.z - fwdZ * back,
      heading: p.heading, pitch: p.pitch * 0.52 - 0.055, roll: p.roll * 0.82,
    };
  }
  cam.f = view.h * 0.98;
  cam.cx = view.w / 2;
  cam.cy = view.h * 0.52;
  cam.w = view.w;
  cam.h = view.h;
  cam.rightX = Math.cos(cam.heading);
  cam.rightZ = Math.sin(cam.heading);
  cam.fwdX = Math.sin(cam.heading);
  cam.fwdZ = -Math.cos(cam.heading);
  return cam;
}

// World point -> screen point, or null when behind the camera.
export function project(cam, x, y, z) {
  const dx = x - cam.x;
  const dy = y - cam.y;
  const dz = z - cam.z;
  const camX = dx * cam.rightX + dz * cam.rightZ;
  const camZ = dx * cam.fwdX + dz * cam.fwdZ;
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const y2 = dy * cp - camZ * sp;
  const z2 = dy * sp + camZ * cp;
  if (z2 < 3.5) return null;
  const cr = Math.cos(cam.roll);
  const sr = Math.sin(cam.roll);
  const xr = camX * cr - y2 * sr;
  const yr = camX * sr + y2 * cr;
  return {
    x: cam.cx + (cam.f * xr) / z2,
    y: cam.cy - (cam.f * yr) / z2,
    depth: z2,
    scale: cam.f / z2,
  };
}

function polygon(ctx, points, fill) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

// ---------- scene ----------------------------------------------------------
export function drawScene(ctx, state, view) {
  const cam = makeCamera(state, view);
  const sky = state.mission.sky;
  drawSky(ctx, state, cam, sky);
  drawMountains(ctx, state, cam, sky);
  drawTerrain(ctx, state, cam, sky);
  drawRunway(ctx, state, cam, sky);
  drawScenery(ctx, state, cam, sky);
  drawRings(ctx, state, cam, sky);
  drawContrail(ctx, state, cam);
  drawParticles(ctx, state, cam);
  drawClouds(ctx, state, cam, sky);
  drawBirds(ctx, state, cam, sky);
  if (view.camMode === 'cockpit') drawCockpit(ctx, state, view, sky);
  else drawAircraft(ctx, state, cam, view, sky);
  drawAtmosphere(ctx, state, view, sky);
  return cam;
}

function drawSky(ctx, state, cam, sky) {
  const g = ctx.createLinearGradient(0, 0, 0, cam.h);
  g.addColorStop(0, sky.top);
  g.addColorStop(0.52, sky.mid);
  g.addColorStop(0.78, sky.horizon);
  g.addColorStop(1, sky.fog);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, cam.w, cam.h);

  // Stars fade in with the mission's darkness; positions are hashed by
  // azimuth/elevation cell so they stay fixed to the sky as you turn.
  if (sky.stars > 0) {
    ctx.save();
    for (let i = 0; i < 240; i++) {
      const az = hash2(i, 3, 5) * Math.PI * 2;
      const el = 0.06 + hash2(i, 9, 5) * 1.25;
      const rel = shortestAngle(az - cam.heading);
      if (Math.abs(rel) > 1.15) continue;
      const x = cam.cx + Math.tan(rel) * cam.f;
      const y = cam.cy - Math.tan(el - cam.pitch) * cam.f;
      if (y < -4 || y > cam.h * 0.75) continue;
      const tw = 0.55 + 0.45 * Math.sin(state.time * 2 + i * 1.7);
      ctx.globalAlpha = sky.stars * tw * clamp(el * 2.2, 0, 1);
      ctx.fillStyle = '#eaf1ff';
      const r = hash2(i, 21, 5) > 0.92 ? 1.9 : 1.1;
      ctx.fillRect(x, y, r, r);
    }
    ctx.restore();
  }

  // Sun (or moon at night): disc plus a wide soft glow.
  const rel = shortestAngle(sky.sunAzimuth - cam.heading);
  if (Math.abs(rel) < 1.5) {
    const x = cam.cx + Math.tan(rel) * cam.f;
    const y = cam.cy - Math.tan(sky.sunHeight - cam.pitch) * cam.f;
    const glow = ctx.createRadialGradient(x, y, 4, x, y, cam.h * 0.55);
    glow.addColorStop(0, hexA(sky.sun, 0.85));
    glow.addColorStop(0.25, hexA(sky.sun, 0.28));
    glow.addColorStop(1, hexA(sky.sun, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(x - cam.h * 0.55, y - cam.h * 0.55, cam.h * 1.1, cam.h * 1.1);
    ctx.beginPath();
    ctx.arc(x, y, sky.stars > 0.8 ? 21 : 30, 0, Math.PI * 2);
    ctx.fillStyle = sky.sun;
    ctx.fill();
    if (sky.stars > 0.8) {
      // Moon shadow bite.
      ctx.beginPath();
      ctx.arc(x + 11, y - 6, 18, 0, Math.PI * 2);
      ctx.fillStyle = sky.top;
      ctx.fill();
    }
  }
}

function hexA(hex, alpha) {
  const c = rgb(hex);
  return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
}

function shortestAngle(a) {
  let d = a % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Two silhouette ridges on the horizon, parallaxed by heading.
function drawMountains(ctx, state, cam, sky) {
  const horizonY = cam.cy - Math.tan(-cam.pitch) * cam.f;
  for (const layer of [
    { amp: 0.16, colour: mix(sky.mid, sky.fog, 0.45), seed: 31, base: 6 },
    { amp: 0.1, colour: mix(sky.top, sky.fog, 0.3), seed: 57, base: 22 },
  ]) {
    ctx.beginPath();
    ctx.moveTo(-8, cam.h);
    for (let sx = -8; sx <= cam.w + 8; sx += 14) {
      const az = cam.heading + Math.atan2(sx - cam.cx, cam.f);
      const n = ridgeNoise(az, layer.seed);
      const y = horizonY + layer.base - n * cam.h * layer.amp + Math.sin(cam.roll) * (sx - cam.cx) * 0.9;
      ctx.lineTo(sx, y);
    }
    ctx.lineTo(cam.w + 8, cam.h);
    ctx.closePath();
    ctx.fillStyle = layer.colour;
    ctx.globalAlpha = 0.75;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

function ridgeNoise(az, seed) {
  const x = az * 3.1;
  const ix = Math.floor(x);
  const fx = x - ix;
  const a = hash2(ix, seed, 3);
  const b = hash2(ix + 1, seed, 3);
  const s = fx * fx * (3 - 2 * fx);
  return 0.35 + 0.65 * (a + (b - a) * s) * (0.6 + 0.4 * hash2(ix, seed + 9, 3));
}

// ---------- terrain --------------------------------------------------------
const TERRAIN_ROWS = 46;
const TERRAIN_COLS = 39;

function terrainColour(x, z, h, slope, sky) {
  let base;
  if (isWater(x, z, h)) base = '#2e6f9e';
  else if (h < 15) base = '#c9bd8f';
  else if (h < 90) {
    const tint = fieldTint(x, z);
    base = tint < 0.33 ? '#6fae4e' : tint < 0.62 ? '#86b957' : tint < 0.85 ? '#a9b95c' : '#5d9c4a';
  } else if (h < 210) base = '#4e8a4c';
  else if (h < 340) base = '#5d7a52';
  else if (h < 470) base = '#7a7d78';
  else base = '#e8edf2';
  if (slope > 26 && h >= 90) base = '#6e6a63';
  const light = clamp(0.34 + slope * -0.004 + sky.ambient * 0.66, 0.3, 1.18);
  return shade(base, light);
}

function drawTerrain(ctx, state, cam, sky) {
  // Grid in heading space: exponential rows ahead, columns fanning out.
  const rows = [];
  for (let r = 0; r < TERRAIN_ROWS; r++) {
    const dist = 26 * Math.pow(1.155, r); // 26 m .. ~6.4 km
    const halfWidth = dist * 1.25 + 60;
    const row = [];
    for (let c = 0; c < TERRAIN_COLS; c++) {
      const lat = (c / (TERRAIN_COLS - 1) - 0.5) * 2 * halfWidth;
      const wx = cam.x + cam.fwdX * dist + cam.rightX * lat;
      const wz = cam.z + cam.fwdZ * dist + cam.rightZ * lat;
      const h = terrainHeight(wx, wz);
      row.push({ wx, wz, h, dist, screen: project(cam, wx, h, wz) });
    }
    rows.push(row);
  }
  for (let r = TERRAIN_ROWS - 2; r >= 0; r--) {
    const near = rows[r];
    const far = rows[r + 1];
    for (let c = 0; c < TERRAIN_COLS - 1; c++) {
      const a = near[c];
      const b = near[c + 1];
      const d = far[c + 1];
      const e = far[c];
      if (!a.screen || !b.screen || !d.screen || !e.screen) continue;
      const mx = (a.wx + d.wx) / 2;
      const mz = (a.wz + d.wz) / 2;
      const mh = (a.h + b.h + d.h + e.h) / 4;
      const slope = Math.abs(b.h - a.h) + Math.abs(e.h - a.h);
      let colour = terrainColour(mx, mz, mh, slope, sky);
      const fogT = clamp((a.dist - 1500) / 4200, 0, 0.88);
      if (fogT > 0.01) colour = mixRgb(colour, sky.fog, fogT);
      polygon(ctx, [a.screen, b.screen, d.screen, e.screen], colour);
    }
  }
}

function mixRgb(rgbString, hex, t) {
  const m = rgbString.match(/\d+/g).map(Number);
  const c = rgb(hex);
  return `rgb(${Math.round(lerp(m[0], c[0], t))},${Math.round(lerp(m[1], c[1], t))},${Math.round(lerp(m[2], c[2], t))})`;
}

// ---------- runway ---------------------------------------------------------
function drawRunway(ctx, state, cam, sky) {
  const y = RUNWAY.elevation + 0.4;
  const hw = RUNWAY.width / 2;
  const corners = [
    project(cam, RUNWAY.x - hw, y, RUNWAY.zSouth),
    project(cam, RUNWAY.x + hw, y, RUNWAY.zSouth),
    project(cam, RUNWAY.x + hw, y, RUNWAY.zNorth),
    project(cam, RUNWAY.x - hw, y, RUNWAY.zNorth),
  ];
  if (corners.some((c) => !c)) return;
  const night = sky.ambient < 0.85;
  polygon(ctx, corners, night ? '#23272e' : '#33373d');
  // Apron slab east of the strip.
  const apron = [
    project(cam, 42, y - 0.1, 165), project(cam, 198, y - 0.1, 165),
    project(cam, 198, y - 0.1, -145), project(cam, 42, y - 0.1, -145),
  ];
  if (apron.every(Boolean)) polygon(ctx, apron, night ? '#2b3038' : '#5a616b');

  const stripe = (x0, z0, x1, z1, w, colour) => {
    const pts = [
      project(cam, x0 - w, y + 0.15, z0), project(cam, x0 + w, y + 0.15, z0),
      project(cam, x1 + w, y + 0.15, z1), project(cam, x1 - w, y + 0.15, z1),
    ];
    if (pts.every(Boolean)) polygon(ctx, pts, colour);
  };
  // Centreline dashes and threshold piano keys.
  for (let z = RUNWAY.zSouth - 60; z > RUNWAY.zNorth + 40; z -= 72) {
    stripe(0, z, 0, z - 34, 0.55, '#e8e6da');
  }
  for (let i = -3; i <= 3; i++) {
    if (i === 0) continue;
    stripe(i * 4.6, RUNWAY.zSouth - 8, i * 4.6, RUNWAY.zSouth - 44, 1.15, '#f2f0e4');
    stripe(i * 4.6, RUNWAY.zNorth + 44, i * 4.6, RUNWAY.zNorth + 8, 1.15, '#f2f0e4');
  }
  // Touchdown zone bars.
  for (const dz of [150, 210, 270]) {
    stripe(-6.5, RUNWAY.zSouth - dz, -6.5, RUNWAY.zSouth - dz - 26, 1.5, '#e8e6da');
    stripe(6.5, RUNWAY.zSouth - dz, 6.5, RUNWAY.zSouth - dz - 26, 1.5, '#e8e6da');
  }
  // Edge and approach lights: small glowing discs, brighter after dark.
  const lightColour = night ? '#ffd98a' : '#fff2c4';
  for (let z = RUNWAY.zSouth; z >= RUNWAY.zNorth; z -= 72) {
    for (const side of [-1, 1]) {
      const s = project(cam, side * (hw + 3), y + 0.8, z);
      if (s) glowDot(ctx, s, night ? 3.4 : 1.8, lightColour);
    }
  }
  for (let i = 1; i <= 7; i++) {
    const s = project(cam, 0, y + 0.8, RUNWAY.zSouth + i * 62);
    if (s) glowDot(ctx, s, night ? 3.8 : 2, '#bfe3ff');
  }
  // PAPI: four lamps left of the threshold, red/white by glide slope.
  const p = state.plane;
  const distToThreshold = Math.hypot(p.x, p.z - RUNWAY.zSouth);
  const glide = Math.atan2(p.y - RUNWAY.elevation, Math.max(distToThreshold, 1)) * (180 / Math.PI);
  for (let i = 0; i < 4; i++) {
    const s = project(cam, -hw - 10 - i * 4.5, y + 1, RUNWAY.zSouth - 130);
    if (!s) continue;
    const white = glide > 2.2 + i * 0.55;
    glowDot(ctx, s, night ? 4.2 : 2.6, white ? '#ffffff' : '#ff4b3e');
  }
}

function glowDot(ctx, s, r, colour) {
  const radius = clamp(r * Math.sqrt(s.scale) * 0.55, 1.1, 7);
  const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, radius * 2.6);
  g.addColorStop(0, colour);
  g.addColorStop(0.4, hexA('#ffffff', 0.25));
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(s.x, s.y, radius * 2.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(s.x, s.y, radius * 0.55, 0, Math.PI * 2);
  ctx.fillStyle = colour;
  ctx.fill();
}

// ---------- scenery --------------------------------------------------------
function drawScenery(ctx, state, cam, sky) {
  const visible = [];
  for (const tree of state.scenery.trees) {
    const dx = tree.x - cam.x;
    const dz = tree.z - cam.z;
    const depth = dx * cam.fwdX + dz * cam.fwdZ;
    if (depth < 24 || depth > 2100) continue;
    if (Math.abs(dx * cam.rightX + dz * cam.rightZ) > depth * 1.3 + 120) continue;
    visible.push({ kind: 'tree', item: tree, depth });
  }
  for (const house of state.scenery.houses) {
    const dx = house.x - cam.x;
    const dz = house.z - cam.z;
    const depth = dx * cam.fwdX + dz * cam.fwdZ;
    if (depth < 24 || depth > 3200) continue;
    visible.push({ kind: 'house', item: house, depth });
  }
  visible.sort((a, b) => b.depth - a.depth);
  const night = sky.ambient < 0.85;
  for (const v of visible) {
    if (v.kind === 'tree') drawTree(ctx, cam, v.item, sky);
    else drawHouse(ctx, cam, v.item, sky, night, state.time);
  }
}

function drawTree(ctx, cam, tree, sky) {
  const base = project(cam, tree.x, tree.y, tree.z);
  const top = project(cam, tree.x, tree.y + tree.size, tree.z);
  if (!base || !top) return;
  const h = base.y - top.y;
  if (h < 2.5) return;
  const w = h * 0.34;
  const greens = ['#2e6b3e', '#35784a', '#27603a', '#3f8552'];
  const colour = shade(greens[Math.floor(tree.tone * 4) % 4], 0.55 + sky.ambient * 0.55);
  ctx.fillStyle = shade('#5a4632', 0.5 + sky.ambient * 0.5);
  ctx.fillRect(base.x - w * 0.05, base.y - h * 0.16, w * 0.1, h * 0.16);
  ctx.fillStyle = colour;
  for (let tier = 0; tier < 3; tier++) {
    const ty = base.y - h * (0.12 + tier * 0.27);
    const tw = w * (1 - tier * 0.26);
    ctx.beginPath();
    ctx.moveTo(base.x - tw, ty);
    ctx.lineTo(base.x, ty - h * 0.42);
    ctx.lineTo(base.x + tw, ty);
    ctx.closePath();
    ctx.fill();
  }
}

function drawHouse(ctx, cam, house, sky, night, time) {
  const hw = house.w / 2;
  const hd = house.d / 2;
  const y0 = house.y;
  const y1 = house.y + house.hgt;
  const corners = [
    [house.x - hw, house.z - hd], [house.x + hw, house.z - hd],
    [house.x + hw, house.z + hd], [house.x - hw, house.z + hd],
  ];
  const basePts = corners.map(([x, z]) => project(cam, x, y0, z));
  const topPts = corners.map(([x, z]) => project(cam, x, y1, z));
  if (basePts.some((p) => !p) || topPts.some((p) => !p)) return;
  const walls = ['#e6dbc4', '#d9c8a8', '#cbb79b', '#e0d4bd'][Math.floor(house.tone * 4) % 4];
  const wallColour = shade(house.hangar ? '#9aa4ae' : walls, 0.45 + sky.ambient * 0.62);
  // Two visible walls (south and the side facing the camera).
  polygon(ctx, [basePts[3], basePts[2], topPts[2], topPts[3]], wallColour);
  polygon(ctx, [basePts[2], basePts[1], topPts[1], topPts[2]], shade(house.hangar ? '#8b95a0' : walls, 0.38 + sky.ambient * 0.55));
  // Roof: a prism ridge along the long axis, or a flat cap for the tower.
  const ridgeY = y1 + (house.tower ? 2 : house.hgt * 0.52);
  const ridgeA = project(cam, house.x - hw * 0.92, ridgeY, house.z);
  const ridgeB = project(cam, house.x + hw * 0.92, ridgeY, house.z);
  if (!ridgeA || !ridgeB) return;
  const roofs = ['#a24a38', '#7d4a3a', '#5d6b7a', '#8a5a40'];
  const roofColour = shade(roofs[Math.floor(house.roof * 4) % 4], 0.42 + sky.ambient * 0.6);
  polygon(ctx, [topPts[3], topPts[2], ridgeB, ridgeA], roofColour);
  polygon(ctx, [topPts[2], topPts[1], ridgeB], shade(roofs[Math.floor(house.roof * 4) % 4], 0.34 + sky.ambient * 0.5));
  if (house.tower) {
    // Lit cab windows and a blinking beacon.
    const cab = project(cam, house.x, y1 + 1, house.z);
    if (cab) {
      ctx.fillStyle = night ? '#ffe9a8' : '#bfe0f2';
      const s = clamp(cab.scale * 7, 2, 26);
      ctx.fillRect(cab.x - s / 2, cab.y - s * 0.32, s, s * 0.4);
    }
    if (Math.sin(time * 2.4) > 0.2) {
      const beacon = project(cam, house.x, ridgeY + 3, house.z);
      if (beacon) glowDot(ctx, beacon, 4, '#ff5545');
    }
  } else if (night) {
    // Warm windows after dark.
    const win = project(cam, house.x, y0 + house.hgt * 0.55, house.z + hd + 0.2);
    if (win && win.depth < 1500) glowDot(ctx, win, 2.6, '#ffd98a');
  }
}

// ---------- rings ----------------------------------------------------------
function drawRings(ctx, state, cam, sky) {
  const ordered = state.rings
    .map((ring, i) => ({ ring, i, depth: (ring.x - cam.x) * cam.fwdX + (ring.z - cam.z) * cam.fwdZ }))
    .filter((r) => r.depth > -80)
    .sort((a, b) => b.depth - a.depth);
  for (const { ring, i } of ordered) {
    const isNext = i === state.nextRing;
    const centre = project(cam, ring.x, ring.y, ring.z);
    if (!centre) continue;
    // Ring circle in its own plane: right vector is horizontal, up is Y.
    const rx = Math.cos(ring.heading);
    const rz = Math.sin(ring.heading);
    const points = [];
    for (let s = 0; s <= 44; s++) {
      const a = (s / 44) * Math.PI * 2;
      const px = ring.x + rx * Math.cos(a) * ring.radius;
      const pz = ring.z + rz * Math.cos(a) * ring.radius;
      const py = ring.y + Math.sin(a) * ring.radius;
      points.push(project(cam, px, py, pz));
    }
    if (points.some((p) => !p)) continue;
    const colour = ring.done ? '#39d0c4' : isNext ? '#ffd76a' : '#7fd4ff';
    const alpha = ring.done ? 0.4 : isNext ? 1 : 0.62;
    if (isNext) {
      // Beacon pillar so the live gate reads from across the valley.
      const groundY = terrainHeight(ring.x, ring.z);
      const foot = project(cam, ring.x, groundY, ring.z);
      if (foot) {
        const grad = ctx.createLinearGradient(0, centre.y, 0, foot.y);
        grad.addColorStop(0, 'rgba(255,215,106,0.34)');
        grad.addColorStop(1, 'rgba(255,215,106,0)');
        ctx.fillStyle = grad;
        const bw = clamp(centre.scale * 7, 3, 60);
        ctx.fillRect(centre.x - bw / 2, centre.y, bw, foot.y - centre.y);
      }
      // Translucent disc inside the live ring.
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (const pt of points) ctx.lineTo(pt.x, pt.y);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,215,106,0.10)';
      ctx.fill();
    }
    const width = clamp(centre.scale * (isNext ? 2.6 : 1.7), 1.6, 15);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineJoin = 'round';
    for (const [w, style] of [[width * 2.6, hexA('#000000', 0.18)], [width, colour]]) {
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (const pt of points) ctx.lineTo(pt.x, pt.y);
      ctx.closePath();
      ctx.strokeStyle = style === colour ? colour : style;
      ctx.lineWidth = w;
      if (style === colour && isNext) {
        ctx.shadowColor = colour;
        ctx.shadowBlur = 16;
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    // Rotating chevrons on the live ring point the way through.
    if (isNext) {
      ctx.fillStyle = '#fff3cf';
      for (let k = 0; k < 4; k++) {
        const a = state.time * 1.5 + (k * Math.PI) / 2;
        const px = ring.x + rx * Math.cos(a) * ring.radius;
        const pz = ring.z + rz * Math.cos(a) * ring.radius;
        const py = ring.y + Math.sin(a) * ring.radius;
        const s = project(cam, px, py, pz);
        if (!s) continue;
        const r = clamp(s.scale * 2.2, 2, 11);
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      // Gate number floating at the top of the ring.
      const label = project(cam, ring.x, ring.y + ring.radius + 9, ring.z);
      if (label && label.depth < 2600) {
        ctx.font = `700 ${clamp(label.scale * 11, 11, 34)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(10,18,30,0.55)';
        ctx.fillText(String(i + 1), label.x + 1.5, label.y + 1.5);
        ctx.fillStyle = '#ffe9a8';
        ctx.fillText(String(i + 1), label.x, label.y);
      }
    }
    ctx.restore();
  }
}

// ---------- trails, particles, clouds, birds --------------------------------
function drawContrail(ctx, state, cam) {
  for (const key of ['left', 'right']) {
    const trail = state.contrail[key];
    if (trail.length < 3) continue;
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 1; i < trail.length; i++) {
      const a = project(cam, trail[i - 1].x, trail[i - 1].y, trail[i - 1].z);
      const b = project(cam, trail[i].x, trail[i].y, trail[i].z);
      if (!a || !b) continue;
      const fade = 1 - trail[i].life / 2.6;
      ctx.strokeStyle = `rgba(245,250,255,${0.34 * fade})`;
      ctx.lineWidth = clamp(b.scale * (0.7 + trail[i].life * 1.5), 1, 13);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawParticles(ctx, state, cam) {
  for (const pt of state.particles) {
    const s = project(cam, pt.x, pt.y, pt.z);
    if (!s) continue;
    const fade = 1 - pt.life / pt.maxLife;
    ctx.globalAlpha = fade * 0.95;
    ctx.fillStyle = pt.colour;
    ctx.beginPath();
    ctx.arc(s.x, s.y, clamp(s.scale * pt.size * 0.32, 1, 9), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawClouds(ctx, state, cam, sky) {
  const drift = state.time * 3.2;
  const visible = [];
  for (const cloud of state.scenery.clouds) {
    const x = cloud.x + drift;
    const dx = x - cam.x;
    const dz = cloud.z - cam.z;
    const depth = dx * cam.fwdX + dz * cam.fwdZ;
    if (depth < 120 || depth > 6200) continue;
    visible.push({ cloud, x, depth });
  }
  visible.sort((a, b) => b.depth - a.depth);
  for (const { cloud, x } of visible) {
    const centre = project(cam, x, cloud.y, cloud.z);
    if (!centre) continue;
    const w = cloud.size * centre.scale;
    if (w < 8) continue;
    const base = sky.stars > 0.5 ? 'rgba(38,54,84,' : sky.ambient < 0.85 ? 'rgba(255,196,168,' : 'rgba(255,255,255,';
    ctx.save();
    for (let puff = 0; puff < 6; puff++) {
      const ox = (hash2(puff, Math.floor(cloud.tone * 90), 4) - 0.5) * w * 1.15;
      const oy = (hash2(puff, 77, 4) - 0.5) * w * 0.2;
      const r = w * (0.2 + hash2(puff, 31, 4) * 0.22);
      const g = ctx.createRadialGradient(centre.x + ox, centre.y + oy, 0, centre.x + ox, centre.y + oy, r);
      g.addColorStop(0, `${base}${0.34})`);
      g.addColorStop(0.7, `${base}${0.16})`);
      g.addColorStop(1, `${base}0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(centre.x + ox, centre.y + oy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawBirds(ctx, state, cam, sky) {
  if (sky.stars > 0.5) return;
  for (let flock = 0; flock < 2; flock++) {
    const cx = Math.sin(state.time * 0.021 + flock * 2.6) * 1900 + (flock ? -700 : 900);
    const cz = Math.cos(state.time * 0.017 + flock * 1.9) * 1900 - 600;
    const cy = 330 + flock * 90 + Math.sin(state.time * 0.4 + flock) * 14;
    for (let i = 0; i < 7; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const rank = Math.ceil(i / 2);
      const bx = cx + side * rank * 17;
      const bz = cz + rank * 13;
      const s = project(cam, bx, cy + Math.sin(state.time * 3 + i) * 1.6, bz);
      if (!s || s.depth > 2400) continue;
      const w = clamp(s.scale * 3.4, 2, 17);
      const flap = Math.sin(state.time * 9 + i * 1.3) * w * 0.42;
      ctx.strokeStyle = 'rgba(24,34,48,0.8)';
      ctx.lineWidth = clamp(w * 0.13, 1, 2.6);
      ctx.beginPath();
      ctx.moveTo(s.x - w, s.y + flap);
      ctx.quadraticCurveTo(s.x - w * 0.3, s.y - w * 0.24, s.x, s.y);
      ctx.quadraticCurveTo(s.x + w * 0.3, s.y - w * 0.24, s.x + w, s.y + flap);
      ctx.stroke();
    }
  }
}

// ---------- the aircraft -----------------------------------------------------
export function drawAircraft(ctx, state, cam, view, sky) {
  const p = state.plane;
  const anchor = project(cam, p.x, p.y, p.z);
  if (!anchor) return;
  const s = (view.h / 720) * 1.06;
  const shakeX = Math.sin(state.time * 47) * state.shake * 3.2;
  const shakeY = Math.cos(state.time * 53) * state.shake * 2.6;
  ctx.save();
  ctx.translate(anchor.x + shakeX, anchor.y + view.h * 0.045 - p.pitch * 34 * s + shakeY);
  ctx.rotate(p.roll * 0.94);
  ctx.scale(s, s);

  const night = sky.ambient < 0.85;
  const body = night ? '#c8d2dc' : '#eef2f5';
  const bodyShade = night ? '#8d99a6' : '#b9c6d2';
  const accent = '#e4572e';
  const accentDark = '#b53f1d';
  const glass = night ? '#2b4a6e' : '#7fc4e8';

  // Landing-light cone after dark.
  if (night) {
    const cone = ctx.createLinearGradient(0, -110, 0, -330);
    cone.addColorStop(0, 'rgba(255,240,190,0.34)');
    cone.addColorStop(1, 'rgba(255,240,190,0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(-9, -108);
    ctx.lineTo(9, -108);
    ctx.lineTo(74, -330);
    ctx.lineTo(-74, -330);
    ctx.closePath();
    ctx.fill();
  }

  // Propeller disc, blurred, with two blade ghosts.
  ctx.save();
  ctx.translate(0, -112);
  ctx.fillStyle = 'rgba(30,36,44,0.20)';
  ctx.beginPath();
  ctx.ellipse(0, 0, 62, 17, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,36,44,0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(0, 0, 62, 17, 0, 0, Math.PI * 2);
  ctx.stroke();
  const bladeAngle = state.time * (14 + p.throttle * 46);
  ctx.strokeStyle = 'rgba(24,28,34,0.55)';
  ctx.lineWidth = 5;
  for (const off of [0, Math.PI]) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(bladeAngle + off) * 58, Math.sin(bladeAngle + off) * 15);
    ctx.stroke();
  }
  ctx.restore();

  // Wings with swept tips, accent leading edges and live ailerons.
  const aileron = clamp(state.inputRoll ?? 0, -1, 1);
  for (const side of [-1, 1]) {
    const grad = ctx.createLinearGradient(0, -44, 0, 26);
    grad.addColorStop(0, body);
    grad.addColorStop(1, bodyShade);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(side * 13, -40);
    ctx.lineTo(side * 150, -12);
    ctx.quadraticCurveTo(side * 176, -6, side * 174, 8);
    ctx.lineTo(side * 158, 20);
    ctx.lineTo(side * 15, 14);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(40,52,66,0.35)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // Accent tip and stripe.
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(side * 138, -15);
    ctx.lineTo(side * 150, -12);
    ctx.quadraticCurveTo(side * 176, -6, side * 174, 8);
    ctx.lineTo(side * 158, 20);
    ctx.lineTo(side * 140, 17);
    ctx.closePath();
    ctx.fill();
    // Aileron, deflected against the roll input on each side.
    const deflect = aileron * side * 7;
    ctx.fillStyle = shade('#d7e0e8', night ? 0.8 : 1);
    ctx.beginPath();
    ctx.moveTo(side * 96, 12);
    ctx.lineTo(side * 152, 18);
    ctx.lineTo(side * 150, 18 + deflect);
    ctx.lineTo(side * 96, 12 + deflect * 0.7);
    ctx.closePath();
    ctx.fill();
    // Fixed gear leg and wheel fairing.
    ctx.strokeStyle = '#3c4652';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(side * 42, 12);
    ctx.lineTo(side * 52, 44);
    ctx.stroke();
    ctx.fillStyle = accentDark;
    ctx.beginPath();
    ctx.ellipse(side * 54, 52, 8, 15, side * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#22282f';
    ctx.beginPath();
    ctx.ellipse(side * 54, 60, 6.5, 8, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fuselage: nose to tail, tapering away from the camera.
  const fus = ctx.createLinearGradient(-24, 0, 24, 0);
  fus.addColorStop(0, bodyShade);
  fus.addColorStop(0.42, body);
  fus.addColorStop(0.58, body);
  fus.addColorStop(1, bodyShade);
  ctx.fillStyle = fus;
  ctx.beginPath();
  ctx.moveTo(0, -118);
  ctx.bezierCurveTo(17, -112, 22, -86, 21, -48);
  ctx.bezierCurveTo(20, 6, 15, 58, 8, 96);
  ctx.lineTo(-8, 96);
  ctx.bezierCurveTo(-15, 58, -20, 6, -21, -48);
  ctx.bezierCurveTo(-22, -86, -17, -112, 0, -118);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(40,52,66,0.4)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // Cheatline stripes running the length of the hull.
  for (const side of [-1, 1]) {
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4.4;
    ctx.beginPath();
    ctx.moveTo(side * 13, -96);
    ctx.bezierCurveTo(side * 18, -40, side * 15, 30, side * 7, 90);
    ctx.stroke();
  }
  // Spinner.
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.ellipse(0, -112, 8.5, 11, 0, 0, Math.PI * 2);
  ctx.fill();

  // Canopy glass with a sky reflection streak.
  const canopyGrad = ctx.createLinearGradient(-16, -92, 16, -30);
  canopyGrad.addColorStop(0, night ? '#46688c' : '#bfe6f7');
  canopyGrad.addColorStop(0.55, glass);
  canopyGrad.addColorStop(1, night ? '#1d3249' : '#4d93bd');
  ctx.fillStyle = canopyGrad;
  ctx.beginPath();
  ctx.ellipse(0, -62, 15.5, 33, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,44,60,0.55)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(-8, -86);
  ctx.quadraticCurveTo(-11, -62, -6, -40);
  ctx.stroke();
  // Canopy frame hoop.
  ctx.strokeStyle = 'rgba(30,44,60,0.6)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.ellipse(0, -52, 15.5, 9, 0, 0.15, Math.PI - 0.15);
  ctx.stroke();

  // Tail: fin rising toward the camera, tailplane and elevator.
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(0, 18);
  ctx.quadraticCurveTo(4.5, 58, 5, 98);
  ctx.lineTo(-5, 98);
  ctx.quadraticCurveTo(-4.5, 58, 0, 18);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.save();
  ctx.translate(0, 74);
  ctx.rotate(Math.PI / 2);
  ctx.fillText('KV-07', 0, 4);
  ctx.restore();
  for (const side of [-1, 1]) {
    const grad = ctx.createLinearGradient(0, 66, 0, 104);
    grad.addColorStop(0, body);
    grad.addColorStop(1, bodyShade);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(side * 6, 74);
    ctx.lineTo(side * 76, 84);
    ctx.quadraticCurveTo(side * 86, 88, side * 82, 97);
    ctx.lineTo(side * 8, 99);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(40,52,66,0.35)';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(side * 64, 82);
    ctx.lineTo(side * 76, 84);
    ctx.quadraticCurveTo(side * 86, 88, side * 82, 97);
    ctx.lineTo(side * 64, 96);
    ctx.closePath();
    ctx.fill();
  }
  // Tail wheel.
  ctx.fillStyle = '#22282f';
  ctx.beginPath();
  ctx.ellipse(0, 106, 5, 7, 0, 0, Math.PI * 2);
  ctx.fill();

  // Navigation lights: red left, green right, white tail strobe.
  const blink = Math.sin(state.time * 5.2) > 0.55;
  const light = (x, y, colour, r) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3.2);
    g.addColorStop(0, colour);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r * 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.55, 0, Math.PI * 2);
    ctx.fill();
  };
  light(-172, 2, '#ff4438', night ? 5 : 3.4);
  light(172, 2, '#2fe673', night ? 5 : 3.4);
  if (blink) light(0, 100, '#ffffff', 4.6);

  ctx.restore();
}

// ---------- cockpit ----------------------------------------------------------
function drawCockpit(ctx, state, view, sky) {
  const { w, h } = view;
  const night = sky.ambient < 0.85;
  ctx.save();
  // Nose cowling ahead, low in the frame.
  const noseGrad = ctx.createLinearGradient(0, h * 0.72, 0, h);
  noseGrad.addColorStop(0, night ? '#aeb9c4' : '#e8edf1');
  noseGrad.addColorStop(1, night ? '#6d7987' : '#a9b7c4');
  ctx.fillStyle = noseGrad;
  ctx.beginPath();
  ctx.moveTo(w * 0.40, h);
  ctx.quadraticCurveTo(w * 0.455, h * 0.76, w * 0.5, h * 0.745);
  ctx.quadraticCurveTo(w * 0.545, h * 0.76, w * 0.60, h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#e4572e';
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.752, w * 0.013, h * 0.014, 0, 0, Math.PI * 2);
  ctx.fill();
  // Prop blur arc across the nose, faint enough to read as motion.
  ctx.strokeStyle = 'rgba(28,34,42,0.13)';
  ctx.lineWidth = h * 0.008;
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.752, w * 0.105, h * 0.03, 0, Math.PI * 1.08, Math.PI * 1.92);
  ctx.stroke();

  // Glareshield and instrument panel.
  const panelY = h * 0.845;
  const panelGrad = ctx.createLinearGradient(0, panelY, 0, h);
  panelGrad.addColorStop(0, night ? '#1c2735' : '#2c3947');
  panelGrad.addColorStop(1, '#10161f');
  ctx.fillStyle = panelGrad;
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(0, panelY + h * 0.03);
  ctx.quadraticCurveTo(w * 0.5, panelY - h * 0.055, w, panelY + h * 0.03);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, panelY + h * 0.03);
  ctx.quadraticCurveTo(w * 0.5, panelY - h * 0.055, w, panelY + h * 0.03);
  ctx.stroke();

  // Lit gauges: attitude, heading, altimeter, engine.
  const p = state.plane;
  const gauge = (cx, cy, r, draw) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#0b1119';
    ctx.fill();
    ctx.strokeStyle = night ? '#ffb45e' : '#5b7186';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r - 2, 0, Math.PI * 2);
    ctx.clip();
    draw(cx, cy, r);
    ctx.restore();
  };
  const gy = h * 0.935;
  const gr = h * 0.052;
  gauge(w * 0.395, gy, gr, (cx, cy, r) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-p.roll);
    ctx.fillStyle = '#3d7dc4';
    ctx.fillRect(-r, -r + p.pitch * r * 1.4, r * 2, r);
    ctx.fillStyle = '#8a6a45';
    ctx.fillRect(-r, p.pitch * r * 1.4, r * 2, r);
    ctx.restore();
    ctx.strokeStyle = '#ffd76a';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.55, cy);
    ctx.lineTo(cx - r * 0.16, cy);
    ctx.moveTo(cx + r * 0.16, cy);
    ctx.lineTo(cx + r * 0.55, cy);
    ctx.stroke();
  });
  gauge(w * 0.5, gy, gr, (cx, cy, r) => {
    ctx.fillStyle = '#e8eef4';
    ctx.font = `700 ${r * 0.52}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    const points = ['N', 'E', 'S', 'W'];
    for (let i = 0; i < 4; i++) {
      const a = i * (Math.PI / 2) - p.heading;
      ctx.fillText(points[i], cx + Math.sin(a) * r * 0.62, cy - Math.cos(a) * r * 0.62 + r * 0.18);
    }
    ctx.fillStyle = '#ffd76a';
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.34);
    ctx.lineTo(cx - r * 0.14, cy + r * 0.3);
    ctx.lineTo(cx + r * 0.14, cy + r * 0.3);
    ctx.closePath();
    ctx.fill();
  });
  gauge(w * 0.605, gy, gr, (cx, cy, r) => {
    const altFt = Math.max(0, (p.y - RUNWAY.elevation) * 3.281);
    const a = (altFt / 1000) * Math.PI * 2 - Math.PI / 2;
    ctx.strokeStyle = '#e8eef4';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * r * 0.78, cy + Math.sin(a) * r * 0.78);
    ctx.stroke();
    ctx.fillStyle = '#9fd8ff';
    ctx.font = `700 ${r * 0.4}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(altFt)), cx, cy + r * 0.62);
  });
  // Throttle quadrant lamps.
  for (let i = 0; i < 5; i++) {
    const lit = p.throttle * 5 > i;
    ctx.fillStyle = lit ? (i > 3 ? '#ff9e5e' : '#7fe6a8') : 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.arc(w * 0.665 + i * w * 0.016, gy, h * 0.008, 0, Math.PI * 2);
    ctx.fill();
  }
  // Windscreen pillars.
  ctx.strokeStyle = 'rgba(16,22,31,0.92)';
  ctx.lineWidth = w * 0.016;
  ctx.beginPath();
  ctx.moveTo(w * 0.015, h);
  ctx.quadraticCurveTo(w * 0.055, h * 0.42, w * 0.16, h * 0.02);
  ctx.moveTo(w * 0.985, h);
  ctx.quadraticCurveTo(w * 0.945, h * 0.42, w * 0.84, h * 0.02);
  ctx.stroke();
  ctx.restore();
}

// Vignette, ring flash and speed streaks: cheap polish, drawn last.
function drawAtmosphere(ctx, state, view, sky) {
  const { w, h } = view;
  const p = state.plane;
  if (p.speed > 92) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.20)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 22; i++) {
      const a = hash2(i, Math.floor(state.time * 9), 8) * Math.PI * 2;
      const r0 = Math.min(w, h) * (0.42 + hash2(i, 4, 8) * 0.3);
      const len = (p.speed - 92) * (1.1 + hash2(i, 6, 8));
      const x = w / 2 + Math.cos(a) * r0;
      const y = h / 2 + Math.sin(a) * r0 * 0.72;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len * 0.72);
      ctx.stroke();
    }
    ctx.restore();
  }
  if (state.flash > 0) {
    ctx.fillStyle = `rgba(255,215,106,${state.flash * 0.16})`;
    ctx.fillRect(0, 0, w, h);
  }
  const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.42, w / 2, h / 2, Math.max(w, h) * 0.78);
  vg.addColorStop(0, 'rgba(6,12,22,0)');
  vg.addColorStop(1, `rgba(6,12,22,${sky.stars > 0.5 ? 0.42 : 0.26})`);
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);
}

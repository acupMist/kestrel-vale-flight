// Deterministic randomness: every route, tree and cloud in the vale comes
// from a seeded generator, so a mission always flies the same course and
// the screenshot scenes render identically on every machine.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Integer lattice hash -> [0, 1). Stable across engines because it only
// uses 32-bit integer arithmetic.
export function hash2(ix, iz, seed = 0) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

// Value noise over the world plane, bilinearly smoothed between lattice
// points `scale` metres apart.
export function valueNoise(x, z, scale, seed = 0) {
  const gx = x / scale;
  const gz = z / scale;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = smooth(gx - ix);
  const fz = smooth(gz - iz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

// Fractal sum of value-noise octaves, normalised to roughly [0, 1].
export function fbm(x, z, scale, octaves, seed = 0) {
  let sum = 0;
  let amp = 0.55;
  let total = 0;
  let s = scale;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x, z, s, seed + i * 101) * amp;
    total += amp;
    amp *= 0.5;
    s *= 0.48;
  }
  return sum / total;
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const TAU = Math.PI * 2;

// Shortest signed difference between two angles, in (-PI, PI].
export function angleDelta(a, b) {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

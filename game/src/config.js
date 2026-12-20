// Kestrel Vale — mission definitions and the shared flight constants.
// A mission is one sortie: a seeded ring route over the valley, a time of
// day (which drives the whole palette), weather, and how the sortie ends.

export const WORLD = {
  radius: 5400, // soft boundary of the playable valley, metres from origin
  fieldElevation: 24, // runway height, metres
  ceiling: 1150, // soft altitude ceiling
};

export const PLANE = {
  name: 'KV-7 Kestrel',
  registration: 'KV-07',
  stallSpeed: 30, // m/s; below this the nose drops and the airframe shakes
  maxSpeed: 138,
  cruiseSpeed: 64,
  maxPitch: 0.62,
  maxRoll: 1.02,
};

export const MISSIONS = [
  {
    id: 'dawn-ring-run',
    name: '1 · Dawn Ring Run',
    brief: 'Eight wide rings over the river as the sun comes up. Learn the Kestrel, then bring her home.',
    seed: 1207,
    rings: 8,
    ringRadius: 46,
    legLength: [720, 920],
    turn: 0.34, // max heading change per leg, radians
    cruiseAlt: [250, 380],
    wind: 1.5,
    fuel: 100,
    parSeconds: 150,
    requireLanding: false,
    sky: {
      top: '#2e5f9e', mid: '#7fb2dd', horizon: '#f6c98b', sun: '#ffd9a0',
      fog: '#c8d9e8', sunAzimuth: 0.52, sunHeight: 0.13, stars: 0, ambient: 0.92,
    },
  },
  {
    id: 'canyon-gates',
    name: '2 · Canyon Gates',
    brief: 'Ten tighter gates threaded low through the hills at midday, with a crosswind pushing you off line.',
    seed: 4411,
    rings: 10,
    ringRadius: 34,
    legLength: [640, 840],
    turn: 0.52,
    cruiseAlt: [170, 300],
    wind: 5.5,
    fuel: 92,
    parSeconds: 165,
    requireLanding: false,
    sky: {
      top: '#1f6fd0', mid: '#5ea9e6', horizon: '#cfe8f7', sun: '#fff3d6',
      fog: '#bcd9ee', sunAzimuth: 2.6, sunHeight: 0.62, stars: 0, ambient: 1.05,
    },
  },
  {
    id: 'dusk-delivery',
    name: '3 · Dusk Delivery',
    brief: 'Run the rings in the last light, then land on runway 09 before the fuel gauge runs dry.',
    seed: 9021,
    rings: 9,
    ringRadius: 38,
    legLength: [680, 880],
    turn: 0.46,
    cruiseAlt: [210, 340],
    wind: 3.2,
    fuel: 94,
    parSeconds: 215,
    requireLanding: true,
    sky: {
      top: '#2b3a6e', mid: '#7a5a8e', horizon: '#ff9e5e', sun: '#ffb37a',
      fog: '#9a7d92', sunAzimuth: 4.9, sunHeight: 0.07, stars: 0.25, ambient: 0.78,
    },
  },
  {
    id: 'night-lights',
    name: '4 · Night Lights',
    brief: 'A night sortie by instruments and runway lights. Twelve rings, then a landing in the dark.',
    seed: 13337,
    rings: 12,
    ringRadius: 40,
    legLength: [660, 860],
    turn: 0.5,
    cruiseAlt: [240, 400],
    wind: 2.4,
    fuel: 96,
    parSeconds: 245,
    requireLanding: true,
    sky: {
      top: '#050d24', mid: '#10254d', horizon: '#274a73', sun: '#e8eef7',
      fog: '#16283f', sunAzimuth: 5.6, sunHeight: 0.34, stars: 1, ambient: 0.5,
    },
  },
];

export const CONTROLS = [
  ['← → / A D', 'bank and turn'],
  ['↑ ↓ / W S', 'climb and descend'],
  ['Shift / Ctrl', 'throttle up / down'],
  ['Mouse drag', 'steer toward the pointer'],
  ['Wheel', 'throttle'],
  ['C', 'chase / cockpit camera'],
  ['T', 'reposition before the next ring (−150 pts)'],
  ['P', 'pause'],
  ['M', 'mute'],
  ['R', 'restart sortie'],
];

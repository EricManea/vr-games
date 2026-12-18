// Laser Maze — level design. 50 levels = 10 sections x 5 levels.
// Every completed section of 5 levels adds a new laser type (10 types in total).
// A level has 3-10 runs. A run = sensor A -> sensor B (new lasers) -> back to A (new lasers).
// Coordinates are in the corridor between the sensors:
//   a = meters along the corridor from the start of the leg, s = sideways (-W/2..W/2), y = height.

export const LEVELS = 50;
export const SECTION = 5;
export const CORRIDOR_W = 1.6; // laser corridor width (meters)
export const SAFE = 0.7; // no lasers this close to a sensor

export const LASER_TYPES = [
  { id: 'static', name: 'Static beam' },
  { id: 'diagonal', name: 'Diagonal beam' },
  { id: 'sidesweep', name: 'Side sweeper' },
  { id: 'updown', name: 'Up-and-down beam' },
  { id: 'rotor', name: 'Rotating beam' },
  { id: 'blink', name: 'Blinking beam' },
  { id: 'fence', name: 'Laser fence' },
  { id: 'scissor', name: 'Scissor beams' },
  { id: 'slider', name: 'Sliding beam' },
  { id: 'tracker', name: 'Tracker beam' },
];

export const sectionOf = (level) => Math.floor((level - 1) / SECTION) + 1; // 1..10
export const runsFor = (level) => 3 + Math.round(((level - 1) * 7) / (LEVELS - 1)); // 3..10
export const typesFor = (level) => LASER_TYPES.slice(0, sectionOf(level));
export const newTypeFor = (level) => LASER_TYPES[sectionOf(level) - 1];

// small seeded random so a run keeps its lasers when you restart it
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
const between = (r, a, b) => a + r() * (b - a);

// lasers for one leg (one way between the sensors)
export function makeLeg(level, legIndex, corridorLen, seed = 1) {
  const r = rng(seed * 7919 + level * 104729 + legIndex * 1299709);
  const usable = Math.max(0, corridorLen - 2 * SAFE);
  const types = typesFor(level);
  const inSection = ((level - 1) % SECTION) + 1; // 1..5
  const wanted = 2 + inSection + Math.floor((sectionOf(level) - 1) / 3);
  const maxBySpace = Math.max(1, Math.floor(usable / 0.75) + 1);
  const n = Math.max(1, Math.min(wanted, maxBySpace));
  const lasers = [];
  for (let i = 0; i < n; i++) {
    const a = n === 1 ? SAFE + usable / 2 : SAFE + (usable * i) / (n - 1);
    // the newest type of the section shows up at least once per leg
    const type = i === Math.floor(n / 2) ? types[types.length - 1].id : pick(r, types).id;
    lasers.push(makeLaser(type, a, r, level));
  }
  return lasers;
}

function makeLaser(type, a, r, level) {
  const speedUp = 1 + (level - 1) / 60; // later levels move a bit faster
  const w = between(r, 0.7, 1.3) * speedUp;
  const ph = r() * Math.PI * 2;
  switch (type) {
    case 'static': return { type, a, y: pick(r, [between(r, 0.35, 0.6), between(r, 1.05, 1.35)]) };
    case 'diagonal': { const lo = between(r, 0.35, 0.6), hi = between(r, 1.3, 1.8); return { type, a, y1: r() < 0.5 ? lo : hi, y2: 0, lo, hi }; }
    case 'sidesweep': return { type, a, w: w * 0.9, ph };
    case 'updown': return { type, a, w: w * 0.8, ph };
    case 'rotor': return { type, a, w: w * 0.6 * (r() < 0.5 ? 1 : -1), ph };
    case 'blink': return { type, a, y: between(r, 0.9, 1.5), on: 1.3, off: 1.1, ph: r() * 2.4 };
    case 'fence': return { type, a, gap: pick(r, [0, 1]) }; // gap low (crawl) or middle (hunch)
    case 'scissor': return { type, a, w: w * 0.7, ph };
    case 'slider': return { type, a, y: between(r, 0.9, 1.4), w: w * 0.7, ph, range: 0.8 };
    case 'tracker': return { type, a, y: 1.2, speed: 0.22 + level / 500 };
    default: return { type: 'static', a, y: 1.1 };
  }
}

// Returns the beams of a laser at time t (seconds since the leg started) as
// [[a1, s1, y1], [a2, s2, y2]] segments. headY is used by the tracker.
export function beams(l, t, dt = 0, headY = 1.6) {
  const hw = CORRIDOR_W / 2;
  const H = (y) => [[l.a, -hw, y], [l.a, hw, y]];
  switch (l.type) {
    case 'static': return [H(l.y)];
    case 'diagonal': return [[[l.a, -hw, l.y1 === l.lo ? l.lo : l.hi], [l.a, hw, l.y1 === l.lo ? l.hi : l.lo]]];
    case 'sidesweep': { const s = hw * 0.92 * Math.sin(l.w * t + l.ph); return [[[l.a, s, 0.3], [l.a, s, 2.0]]]; }
    case 'updown': return [H(1.1 + 0.65 * Math.sin(l.w * t + l.ph))];
    case 'rotor': { const th = l.w * t + l.ph, c = Math.cos(th) * hw, s = Math.sin(th) * hw * 0.9; return [[[l.a, -c, 1.15 - s], [l.a, c, 1.15 + s]]]; }
    case 'blink': { const cyc = l.on + l.off, x = (t + l.ph) % cyc; return x < l.on ? [H(l.y)] : []; }
    case 'fence': return [0.4, 0.95, 1.5].filter((_, i) => i !== l.gap).map((y) => H(y));
    case 'scissor': { const d = 0.65 * Math.abs(Math.sin(l.w * t + l.ph)); return [[[l.a, -hw, 1.1 - d], [l.a, hw, 1.1 + d]], [[l.a, -hw, 1.1 + d], [l.a, hw, 1.1 - d]]]; }
    case 'slider': { const a = l.a + l.range * Math.sin(l.w * t + l.ph); return [[[a, -hw, l.y], [a, hw, l.y]]]; }
    case 'tracker': {
      // slowly follows your head height, so you must move faster than it
      const target = Math.min(1.8, Math.max(0.5, headY - 0.05));
      const step = l.speed * dt;
      l.cur = l.cur == null ? l.y : l.cur + Math.max(-step, Math.min(step, target - l.cur));
      return [H(l.cur)];
    }
    default: return [];
  }
}

// distance from point p to segment ab (3D arrays)
export function distPointSeg(p, a, b) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];
  const len2 = abx * abx + aby * aby + abz * abz || 1e-9;
  const t = Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / len2));
  const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
  return Math.hypot(dx, dy, dz);
}

// distance between two segments (approximate by sampling one of them; fine for short beams)
export function distSegSeg(a1, a2, b1, b2, samples = 12) {
  let best = Infinity;
  for (let i = 0; i <= samples; i++) {
    const k = i / samples;
    const p = [a1[0] + (a2[0] - a1[0]) * k, a1[1] + (a2[1] - a1[1]) * k, a1[2] + (a2[2] - a1[2]) * k];
    best = Math.min(best, distPointSeg(p, b1, b2));
  }
  return best;
}

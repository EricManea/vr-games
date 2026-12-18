// Laws of the Universe — shared law logic (used by the game AND by /api/law).
// A law is { type, params, text, summary }. The engine only knows these types,
// so every law it receives can actually be enforced.

export const BASE = { gravity: 9.8, speed: 2.2, jump: 4.2, radius: 15 };

export const ZONES = ['center', 'edge', 'north_half', 'south_half', 'east_half', 'west_half'];

// group = laws in the same group contradict each other (the older one wins).
export const LAW_TYPES = {
  gravity:        { group: 'gravity', desc: 'Gravity multiplied by scale (0 = no gravity, 3 = very heavy).', params: { scale: [0, 3, 1] } },
  move_speed:     { group: 'speed',   desc: 'Walking speed multiplied by scale (0 = nobody can move).', params: { scale: [0, 3, 1] } },
  no_jump:        { group: 'jump',    desc: 'Nobody can jump.', params: {} },
  jump_power:     { group: 'jump',    desc: 'Jumps are scale times stronger.', params: { scale: [0.5, 4, 2] } },
  float_height:   { group: 'height',  desc: 'Nobody can go lower than meters above the floor (nobody touches the ground).', params: { meters: [0.3, 3, 1] } },
  forbidden_zone: { group: 'zone',    desc: 'Nobody can enter a zone: center, edge, north_half, south_half, east_half, west_half.', params: { zone: ZONES } },
  personal_space: { group: 'space',   desc: 'Nobody can get closer than meters to another player.', params: { meters: [0.5, 6, 2] } },
  hands_limit:    { group: 'hands',   desc: 'mode no_raise = hands cannot go above the head; no_touch = hands cannot touch each other.', params: { mode: ['no_raise', 'no_touch'] } },
  no_turn:        { group: 'turn',    desc: 'Nobody can turn with the stick or pinch-turn.', params: {} },
  player_scale:   { group: 'scale',   desc: 'Every player is scale times their size (0.3 tiny, 3 giant).', params: { scale: [0.3, 3, 1] } },
  world_look:     { group: 'look',    desc: 'Changes the sky: sky = hex color, darkness 0-1, fog 0-1.', params: { sky: 'color', darkness: [0, 1, 0], fog: [0, 1, 0] } },
  arena_shrink:   { group: 'arena',   desc: 'The world platform shrinks to radius meters (normal is 15).', params: { radius: [4, 14, 8] } },
  freeze_laws:    { group: 'freeze',  desc: 'No new laws can be created for the rest of the round.', params: {} },
  cosmetic:       { group: null,      desc: 'Law with no physical effect; only written in the sky. Use when nothing above fits.', params: {} },
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function sanitizeLaw(raw, text = '') {
  if (!raw || typeof raw !== 'object') return null;
  const type = String(raw.type || '').trim();
  const def = LAW_TYPES[type];
  if (!def) return null;
  const inP = raw.params && typeof raw.params === 'object' ? raw.params : {};
  const params = {};
  for (const [key, spec] of Object.entries(def.params)) {
    const v = inP[key];
    if (Array.isArray(spec) && typeof spec[0] === 'number') {
      const n = Number(v);
      params[key] = clamp(Number.isFinite(n) ? n : spec[2], spec[0], spec[1]);
    } else if (Array.isArray(spec)) {
      params[key] = spec.includes(v) ? v : spec[0];
    } else if (spec === 'color') {
      params[key] = /^#[0-9a-fA-F]{6}$/.test(String(v)) ? String(v) : '#05030f';
    }
  }
  const cleanText = String(text || raw.text || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const summary = String(raw.summary || cleanText).replace(/\s+/g, ' ').trim().slice(0, 70);
  return { type, params, text: cleanText, summary: summary || cleanText };
}

// Returns the older law the new one contradicts, or null.
export function findConflict(law, laws = []) {
  const group = LAW_TYPES[law.type]?.group;
  if (!group) return null;
  return laws.find((l) => LAW_TYPES[l.type]?.group === group) || null;
}

export function isFrozen(laws = []) {
  return laws.some((l) => l.type === 'freeze_laws');
}

// The give-up button is above every law.
export function targetsButton(text) {
  return /\b(button|give ?up|quit|surrender|eliminat|leave the game|exit)\b/i.test(text);
}

const BAD = ['fuck', 'shit', 'bitch', 'cunt', 'nigg', 'fag', 'retard', 'rape', 'nazi', 'whore', 'slut', 'dick', 'pussy', 'kill yourself', 'kys'];
export function isOffensive(text) {
  const t = String(text).toLowerCase();
  return BAD.some((w) => t.includes(w));
}

// Effective rules = defaults + every law of the round, applied oldest first.
export function computeRules(laws = []) {
  const r = {
    gravityScale: 1, speedScale: 1, canJump: true, jumpScale: 1, minHeight: 0,
    zone: null, personalSpace: 0, handsNoRaise: false, handsNoTouch: false,
    canTurn: true, playerScale: 1, sky: '#05030f', darkness: 0, fog: 0,
    radius: BASE.radius, frozen: false,
  };
  for (const l of laws) {
    const p = l.params || {};
    switch (l.type) {
      case 'gravity': r.gravityScale = p.scale; break;
      case 'move_speed': r.speedScale = p.scale; break;
      case 'no_jump': r.canJump = false; break;
      case 'jump_power': r.jumpScale = p.scale; break;
      case 'float_height': r.minHeight = p.meters; break;
      case 'forbidden_zone': r.zone = p.zone; break;
      case 'personal_space': r.personalSpace = p.meters; break;
      case 'hands_limit': if (p.mode === 'no_touch') r.handsNoTouch = true; else r.handsNoRaise = true; break;
      case 'no_turn': r.canTurn = false; break;
      case 'player_scale': r.playerScale = p.scale; break;
      case 'world_look': r.sky = p.sky; r.darkness = p.darkness; r.fog = p.fog; break;
      case 'arena_shrink': r.radius = p.radius; break;
      case 'freeze_laws': r.frozen = true; break;
      default: break;
    }
  }
  return r;
}

// Moves (x, z) to the nearest place the laws allow. Returns [x, z, changed].
// others = [{x, z}] positions of the other living players.
export function clampToAllowed(x, z, rules, others = []) {
  let nx = x, nz = z;
  let maxR = rules.radius - 0.3;
  if (rules.zone === 'edge') maxR = Math.min(maxR, rules.radius * 0.7 - 0.3);
  let r = Math.hypot(nx, nz);
  if (r > maxR) { nx *= maxR / r; nz *= maxR / r; }
  if (rules.zone === 'center') {
    const minR = rules.radius * 0.35 + 0.3;
    r = Math.hypot(nx, nz);
    if (r < minR) {
      if (r < 1e-4) { nx = minR; nz = 0; } else { nx *= minR / r; nz *= minR / r; }
    }
  }
  if (rules.zone === 'north_half') nz = Math.max(nz, 0.3);
  if (rules.zone === 'south_half') nz = Math.min(nz, -0.3);
  if (rules.zone === 'east_half') nx = Math.min(nx, -0.3);
  if (rules.zone === 'west_half') nx = Math.max(nx, 0.3);
  if (rules.personalSpace > 0) {
    for (const o of others) {
      const dx = nx - o.x, dz = nz - o.z;
      const d = Math.hypot(dx, dz);
      if (d < rules.personalSpace) {
        if (d < 1e-4) { nx += rules.personalSpace; } else {
          nx = o.x + (dx / d) * rules.personalSpace;
          nz = o.z + (dz / d) * rules.personalSpace;
        }
      }
    }
  }
  const changed = Math.abs(nx - x) > 1e-4 || Math.abs(nz - z) > 1e-4;
  return [nx, nz, changed];
}

// Backup parser used when the AI is unavailable (free limit reached, no key, offline).
export function keywordParse(text) {
  const t = ` ${String(text).toLowerCase()} `;
  const has = (...w) => w.some((x) => t.includes(x));
  const num = (t.match(/(\d+(\.\d+)?)/) || [])[1];
  let law = null;
  if (has('no more law', 'no new law', 'last law', 'laws are frozen')) law = { type: 'freeze_laws', params: {} };
  else if (has('jump')) law = has('no ', 'nobody', 'cannot', "can't", 'forbid', 'never') ? { type: 'no_jump', params: {} } : { type: 'jump_power', params: { scale: 3 } };
  else if (has('gravity', 'heavy', 'float away', 'weightless')) law = { type: 'gravity', params: { scale: has('no gravity', 'zero', 'weightless', 'disappear') ? 0 : has('weak', 'less', 'moon', 'light') ? 0.25 : has('strong', 'heavy', 'double', 'more') ? 2.5 : 0.5 } };
  else if (has('ground', 'floor', 'float')) law = { type: 'float_height', params: { meters: 1 } };
  else if (has('freeze', 'cannot move', "can't move", 'nobody moves', 'statue')) law = { type: 'move_speed', params: { scale: 0 } };
  else if (has('slow')) law = { type: 'move_speed', params: { scale: 0.3 } };
  else if (has('fast', 'speed', 'run')) law = { type: 'move_speed', params: { scale: 2.5 } };
  else if (has('turn', 'rotate', 'look back')) law = { type: 'no_turn', params: {} };
  else if (has('hand')) law = { type: 'hands_limit', params: { mode: has('touch', 'clap') ? 'no_touch' : 'no_raise' } };
  else if (has('close', 'near', 'distance', 'touch anyone', 'apart')) law = { type: 'personal_space', params: { meters: num ? Number(num) : 3 } };
  else if (has('center', 'middle')) law = { type: 'forbidden_zone', params: { zone: 'center' } };
  else if (has('edge', 'border')) law = { type: 'forbidden_zone', params: { zone: 'edge' } };
  else if (has('north')) law = { type: 'forbidden_zone', params: { zone: 'north_half' } };
  else if (has('south')) law = { type: 'forbidden_zone', params: { zone: 'south_half' } };
  else if (has('east')) law = { type: 'forbidden_zone', params: { zone: 'east_half' } };
  else if (has('west')) law = { type: 'forbidden_zone', params: { zone: 'west_half' } };
  else if (has('tiny', 'small', 'shrink everyone')) law = { type: 'player_scale', params: { scale: 0.4 } };
  else if (has('giant', 'huge', 'big', 'tall')) law = { type: 'player_scale', params: { scale: 2.2 } };
  else if (has('world shrink', 'world gets smaller', 'smaller world', 'arena')) law = { type: 'arena_shrink', params: { radius: 7 } };
  else if (has('dark', 'night', 'sun dies', 'no light')) law = { type: 'world_look', params: { sky: '#000000', darkness: 0.8, fog: 0.2 } };
  else if (has('red')) law = { type: 'world_look', params: { sky: '#5a0000', darkness: 0.2, fog: 0 } };
  else if (has('green')) law = { type: 'world_look', params: { sky: '#003a14', darkness: 0.1, fog: 0 } };
  else if (has('fog', 'mist')) law = { type: 'world_look', params: { sky: '#3a3a4a', darkness: 0.2, fog: 0.7 } };
  else law = { type: 'cosmetic', params: {} };
  return sanitizeLaw(law, text);
}

// System prompt for the AI judge (kept here so the game and server agree).
export function judgePrompt(existing = []) {
  const list = Object.entries(LAW_TYPES).map(([k, v]) => `- ${k}: ${v.desc} params: ${JSON.stringify(v.params)}`).join('\n');
  const ex = existing.length ? existing.map((l, i) => `LAW #${i + 1} (${l.type} ${JSON.stringify(l.params)}): ${l.text}`).join('\n') : '(none)';
  return `You are the judge of the VR game "Laws of the Universe". A player wrote a new law of the universe.
Turn it into ONE enforceable law from this list (numbers must stay inside [min, max]; first value of a list = default):
${list}

Rules:
- Pick the type that best matches what the player meant. If nothing fits physically, use "cosmetic".
- If the law tries to stop, change or force the give-up button / quitting / elimination, refuse it.
- If it is offensive, sexual, hateful or about real people, refuse it.
- Laws that already exist ALWAYS win. If the new law contradicts or replaces an existing one of the same kind, refuse it with reason "contradicts LAW #n".
- summary = the law restated in clear English, max 60 characters, starting with a capital letter.

Existing laws:
${ex}

Reply ONLY with JSON: {"ok":true,"type":"...","params":{...},"summary":"..."} or {"ok":false,"reason":"short reason in English"}`;
}

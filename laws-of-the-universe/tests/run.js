// Quick checks for the law logic and the /api/law server function (no AI key needed).
import assert from 'node:assert/strict';
import { keywordParse, computeRules, clampToAllowed, findConflict, sanitizeLaw, targetsButton } from '../public/laws.js';
import handler from '../api/law.js';

const cases = {
  'Nobody can jump': 'no_jump',
  'Gravity is ten times weaker': 'gravity',
  'Everyone walks in slow motion': 'move_speed',
  'Nobody may enter the center': 'forbidden_zone',
  'Everyone is tiny': 'player_scale',
  'The sun dies': 'world_look',
  'Turning is forbidden': 'no_turn',
  'Nobody can touch the ground': 'float_height',
  'No more laws can ever be made': 'freeze_laws',
  'Everyone must be happy': 'cosmetic',
};
for (const [text, type] of Object.entries(cases)) assert.equal(keywordParse(text).type, type, text);

const r = computeRules([keywordParse('Nobody can jump'), keywordParse('Nobody may enter the center')]);
assert.equal(r.canJump, false);
const [x, z, changed] = clampToAllowed(0.5, 0, r);
assert.ok(changed && Math.hypot(x, z) > 5, 'center is blocked');
const [x2, z2, c2] = clampToAllowed(40, 0, computeRules([]));
assert.ok(c2 && x2 < 15 && z2 === 0, 'cannot leave the arena');
const ps = computeRules([sanitizeLaw({ type: 'personal_space', params: { meters: 3 } })]);
const [px, pz] = clampToAllowed(1, 0, ps, [{ x: 0, z: 0 }]);
assert.ok(Math.hypot(px, pz) >= 2.99, 'personal space');
assert.ok(findConflict(keywordParse('Jumps are super strong'), [keywordParse('Nobody can jump')]), 'older jump law wins');
assert.equal(sanitizeLaw({ type: 'gravity', params: { scale: 99 } }).params.scale, 3, 'clamped');
assert.equal(sanitizeLaw({ type: 'hack', params: {} }), null);
assert.ok(targetsButton('Nobody can press the button'));

function call(body) {
  return new Promise((resolve) => {
    const res = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(d) { resolve({ code: this.code, d }); } };
    handler({ method: 'POST', body }, res);
  });
}
delete process.env.LLM_API_KEY;
let out = await call({ text: 'Nobody can jump', laws: [] });
assert.equal(out.d.ok, true); assert.equal(out.d.law.type, 'no_jump'); assert.equal(out.d.source, 'keywords');
out = await call({ text: 'Jumps are three times stronger', laws: [out.d.law] });
assert.equal(out.d.ok, false); assert.match(out.d.reason, /LAW #1/);
out = await call({ text: 'Nobody can press the button', laws: [] });
assert.equal(out.d.ok, false);
out = await call({ text: 'x', laws: [] });
assert.equal(out.d.ok, false);
out = await call({ text: 'Gravity is weak', laws: [{ type: 'freeze_laws', params: {}, text: 'no more laws' }] });
assert.equal(out.d.ok, false);
console.log('All tests passed.');

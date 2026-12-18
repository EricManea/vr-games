// Laser Maze — mixed reality laser course for Meta Quest 3 (and any WebXR headset).
// Place 2 sensors in your room, scan your hand at A, cross the lasers to B, scan, come back to A.
// ANY part of your body touching a laser restarts the run (full-body tracking when the headset supports it).
import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';
import { CanvasPanel, roundRect, wrapText } from './ui.js';
import {
  LEVELS, SECTION, CORRIDOR_W, LASER_TYPES, sectionOf, runsFor, typesFor, newTypeFor, makeLeg, beams, distPointSeg, distSegSeg,
} from './levels.js';

const SCAN_TIME = 0.8; // seconds holding your hand on a sensor
const GRACE = 0.9; // seconds after a scan before lasers can hit you
const BEAM_R = 0.012;

// ---------- save data (per player, on this device) ----------
const store = {
  load() { try { return JSON.parse(localStorage.getItem('laser-maze') || '{}'); } catch { return {}; } },
  save(d) { try { localStorage.setItem('laser-maze', JSON.stringify(d)); } catch { /* ignore */ } },
};
let save = store.load();
save.players ||= {};
let player = save.last || 'Player 1';
const prof = () => (save.players[player] ||= { unlocked: 1, best: {} });

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.03, 100);
camera.position.set(0, 1.6, 1.2);
const rig = new THREE.Group();
rig.add(camera);
scene.add(rig);
scene.add(new THREE.HemisphereLight('#ffffff', '#444466', 1.4));
const dl = new THREE.DirectionalLight('#ffffff', 1.0);
dl.position.set(2, 5, 3);
scene.add(dl);

// virtual room, only when there is no passthrough
const virtualRoom = new THREE.Group();
{
  const floor = new THREE.Mesh(new THREE.CircleGeometry(12, 64), new THREE.MeshStandardMaterial({ color: '#23232c', roughness: 1 }));
  floor.rotation.x = -Math.PI / 2;
  virtualRoom.add(floor, new THREE.GridHelper(24, 48, '#3a3a4a', '#2c2c38'));
}
scene.add(virtualRoom);

// ---------- sensors ----------
function makeSensor(label, color) {
  // a plate stuck on the wall; +z points into the room
  const g = new THREE.Group();
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.03), new THREE.MeshStandardMaterial({ color: '#2b2b36', metalness: 0.6, roughness: 0.3 }));
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.02, 40), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.5 }));
  pad.rotation.x = Math.PI / 2;
  pad.position.z = 0.025;
  const hand = new THREE.Mesh(new THREE.RingGeometry(0.05, 0.085, 40), new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide, transparent: true, opacity: 0.8 }));
  hand.position.z = 0.037;
  const prog = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.145, 48, 1, 0, 0.0001), new THREE.MeshBasicMaterial({ color: '#00ff9c', side: THREE.DoubleSide }));
  prog.position.z = 0.038;
  const panel = new CanvasPanel(700, 360, 0.7, 0.36);
  panel.mesh.position.set(0, 0.42, 0.05);
  g.add(plate, pad, hand, prog, panel.mesh);
  g.userData = { label, pad, prog, panel, color };
  return g;
}
const sensorA = makeSensor('A', '#00d0ff');
const sensorB = makeSensor('B', '#ff9d00');
sensorA.visible = sensorB.visible = false;
scene.add(sensorA, sensorB);

function setProg(sensor, f) {
  const p = sensor.userData.prog;
  p.geometry.dispose();
  p.geometry = new THREE.RingGeometry(0.12, 0.145, 48, 1, 0, Math.max(0.0001, Math.min(1, f) * Math.PI * 2));
}

// ---------- lasers ----------
const laserGroup = new THREE.Group();
scene.add(laserGroup);
const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
const beamCore = new THREE.MeshBasicMaterial({ color: '#ff2030' });
const beamGlow = new THREE.MeshBasicMaterial({ color: '#ff0010', transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false });
const postMat = new THREE.MeshStandardMaterial({ color: '#30303a', metalness: 0.7, roughness: 0.3 });
const beamPool = [];
function beamMesh(i) {
  if (!beamPool[i]) {
    const core = new THREE.Mesh(beamGeo, beamCore);
    const glow = new THREE.Mesh(beamGeo, beamGlow);
    const g = new THREE.Group();
    g.add(core, glow);
    g.userData = { core, glow };
    laserGroup.add(g);
    beamPool[i] = g;
  }
  return beamPool[i];
}
const up = new THREE.Vector3(0, 1, 0);
function placeBeam(g, p1, p2, alpha) {
  const d = new THREE.Vector3().subVectors(p2, p1);
  const len = d.length();
  g.position.copy(p1).addScaledVector(d, 0.5);
  g.quaternion.setFromUnitVectors(up, d.normalize());
  g.userData.core.scale.set(0.006, len, 0.006);
  g.userData.glow.scale.set(0.02, len, 0.02);
  g.userData.glow.material.opacity = 0.25 * alpha;
  g.visible = true;
}
// emitter posts on both sides of the corridor (purely visual)
const posts = new THREE.Group();
scene.add(posts);

// ---------- game state ----------
const G = {
  phase: 'menu', // menu | placeA | placeB | ready | leg | hit | levelDone | finished
  level: 1, run: 1, leg: 0, // leg 0 = A->B, leg 1 = B->A
  legStart: 0, levelStart: 0, hits: 0,
  lasers: [], seed: 1,
  scanFrom: null, scanHold: 0,
  msg: '', msgUntil: 0,
  bodyTracking: false,
};
const A = new THREE.Vector3(), B = new THREE.Vector3();
const axis = new THREE.Vector3(), side = new THREE.Vector3();
let corridorLen = 0;

function setCorridor() {
  axis.subVectors(B, A).setY(0);
  corridorLen = axis.length();
  axis.normalize();
  side.set(-axis.z, 0, axis.x);
  sensorA.position.copy(A);
  sensorB.position.copy(B);
  sensorA.visible = sensorB.visible = true;
  sensorA.lookAt(B.x, A.y, B.z);
  sensorB.lookAt(A.x, B.y, A.z);
  posts.clear();
}
// corridor coords -> world. For the way back (leg 1) the corridor starts at B.
function toWorld([a, s, y], out = new THREE.Vector3()) {
  const from = G.leg === 0 ? A : B;
  const dir = G.leg === 0 ? 1 : -1;
  return out.copy(from).addScaledVector(axis, a * dir).addScaledVector(side, s * dir).setY(y);
}

function legSeed() { return G.seed + G.run * 31 + G.leg * 7; }
function buildLeg() {
  G.lasers = makeLeg(G.level, G.run * 2 + G.leg, corridorLen, legSeed());
  posts.clear();
  for (const l of G.lasers) {
    for (const s of [-1, 1]) {
      const p = toWorld([l.a, s * (CORRIDOR_W / 2 + 0.04), 0]);
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.0, 0.06), postMat);
      m.position.copy(p).setY(1.0);
      posts.add(m);
    }
  }
}
function hidePanels() { sensorA.userData.panel.mesh.visible = sensorB.userData.panel.mesh.visible = false; }
function hideLasers() { for (const g of beamPool) if (g) g.visible = false; posts.clear(); }

function say(msg, secs = 2.5) { G.msg = msg; G.msgUntil = performance.now() + secs * 1000; }

function startLevel(level) {
  G.level = Math.max(1, Math.min(LEVELS, level));
  G.run = 1; G.leg = 0; G.hits = 0;
  G.seed = Math.floor(Math.random() * 1e6);
  G.phase = 'ready';
  G.levelStart = 0;
  hideLasers();
  const sec = sectionOf(G.level);
  const first = (G.level - 1) % SECTION === 0;
  say(first ? `Section ${sec}: NEW LASER — ${newTypeFor(G.level).name}!` : `Level ${G.level}: scan your hand on sensor A`, 4);
}

function onScan(sensorLabel) {
  const t = performance.now() / 1000;
  if (G.phase === 'ready') {
    if (sensorLabel !== 'A') return say('Start the run at sensor A');
    if (!G.levelStart) G.levelStart = t;
    G.phase = 'leg'; G.leg = 0; G.legStart = t;
    buildLeg();
    beep(660, 0.12);
    return say(`Run ${G.run}/${runsFor(G.level)}: go to sensor B`);
  }
  if (G.phase === 'hit') {
    // you go back to the last sensor you scanned and continue from there, same lasers
    const from = G.leg === 0 ? 'A' : 'B';
    if (sensorLabel !== from) return say(`Go back to sensor ${from}, the last one you scanned`);
    G.phase = 'leg'; G.legStart = t;
    buildLeg();
    beep(660, 0.12);
    return say(`Try again: go to sensor ${G.leg === 0 ? 'B' : 'A'}`);
  }
  if (G.phase === 'leg' && G.leg === 0 && sensorLabel === 'B') {
    G.leg = 1; G.legStart = t;
    buildLeg();
    beep(880, 0.12);
    return say('New lasers! Back to sensor A');
  }
  if (G.phase === 'leg' && G.leg === 1 && sensorLabel === 'A') {
    beep(990, 0.15);
    if (G.run >= runsFor(G.level)) return finishLevel();
    G.run += 1; G.leg = 0; G.legStart = t;
    buildLeg();
    return say(`Run ${G.run}/${runsFor(G.level)}: go to sensor B`);
  }
}

function onHit(part) {
  G.phase = 'hit';
  G.hits += 1;
  hideLasers();
  buzz();
  say(`Your ${part} touched a laser! Go back to sensor ${G.leg === 0 ? 'A' : 'B'} and scan again.`, 4);
}

let lastResult = null;
function finishLevel() {
  const time = performance.now() / 1000 - G.levelStart;
  const p = prof();
  const prev = p.best[G.level];
  const record = !prev || time < prev.time;
  if (record) p.best[G.level] = { time, hits: G.hits };
  if (G.level >= p.unlocked) p.unlocked = Math.min(LEVELS, G.level + 1);
  save.last = player;
  store.save(save);
  lastResult = { level: G.level, time, hits: G.hits, record };
  hideLasers();
  G.phase = G.level >= LEVELS ? 'finished' : 'levelDone';
  beep(523, 0.15); setTimeout(() => beep(784, 0.25), 160);
  const sectionDone = G.level % SECTION === 0 && G.level < LEVELS;
  say(sectionDone ? `Section complete! Next: ${LASER_TYPES[sectionOf(G.level)].name}` : 'Level complete!', 5);
  drawMenu();
}

// ---------- sound + haptics ----------
let actx = null;
function beep(freq, dur, type = 'sine', vol = 0.15) {
  try {
    actx ||= new AudioContext();
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.value = vol;
    g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur);
    o.connect(g).connect(actx.destination);
    o.start(); o.stop(actx.currentTime + dur);
  } catch { /* no audio */ }
}
function buzz() {
  beep(120, 0.45, 'sawtooth', 0.25);
  const s = renderer.xr.getSession();
  if (!s) return;
  for (const src of s.inputSources) src.gamepad?.hapticActuators?.[0]?.pulse?.(1, 250);
}

// ---------- input ----------
const ctrlFactory = new XRControllerModelFactory();
const handFactory = new XRHandModelFactory();
const inputs = [];
for (let i = 0; i < 2; i++) {
  const controller = renderer.xr.getController(i);
  const grip = renderer.xr.getControllerGrip(i);
  grip.add(ctrlFactory.createControllerModel(grip));
  const hand = renderer.xr.getHand(i);
  hand.add(handFactory.createHandModel(hand, 'mesh'));
  rig.add(controller, grip, hand);
  const rec = { controller, grip, hand, handedness: null, isHand: false, source: null, pinch: false, poking: false };
  controller.addEventListener('connected', (e) => { rec.handedness = e.data.handedness; rec.isHand = !!e.data.hand; rec.source = e.data; });
  controller.addEventListener('disconnected', () => { rec.source = null; });
  controller.addEventListener('selectstart', () => onSelect(rec));
  inputs.push(rec);
}
const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
function jointPos(rec, name, out) {
  const j = rec.hand?.joints?.[name];
  if (!j || !j.visible) return null;
  return j.getWorldPosition(out);
}
function pointerPos(rec, out) {
  if (!rec.source) return null;
  if (rec.isHand) return jointPos(rec, 'index-finger-tip', out);
  return rec.grip.getWorldPosition(out);
}

// placing sensors: aim with your right hand/controller, pinch or pull the trigger
const ghost = makeSensor('?', '#ffffff');
ghost.traverse((o) => { if (o.material) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.45; } });
ghost.visible = false;
scene.add(ghost);
function placementPoint() {
  const rec = inputs.find((r) => r.handedness === 'right' && r.source) || inputs.find((r) => r.source);
  if (!rec) return null;
  const p = pointerPos(rec, tmp2);
  if (!p) return null;
  // the sensor goes exactly where your hand touches the wall, at that height
  return p.clone().setY(Math.min(1.8, Math.max(0.8, p.y)));
}
function placeHere() {
  const p = placementPoint();
  if (!p) return;
  if (G.phase === 'placeA') {
    A.copy(p);
    sensorA.position.copy(A); sensorA.visible = true;
    camera.getWorldPosition(tmp);
    sensorA.lookAt(tmp.x, A.y, tmp.z); // face into the room
    G.phase = 'placeB';
    beep(700, 0.1);
    say('Now touch the opposite wall and place sensor B (1.5–10 m away)', 5);
  } else if (G.phase === 'placeB') {
    const d = Math.hypot(p.x - A.x, p.z - A.z);
    if (d < 1.5) return say(`Too close (${d.toFixed(1)} m). Go further than 1.5 m.`);
    if (d > 10) return say(`Too far (${d.toFixed(1)} m). Max 10 m.`);
    B.copy(p);
    setCorridor();
    ghost.visible = false;
    beep(900, 0.1);
    startLevel(G.wantLevel || prof().unlocked);
    G.wantLevel = null;
    drawMenu();
  }
}
function onSelect(rec) {
  if (G.phase === 'placeA' || G.phase === 'placeB') return placeHere();
  if (menuPanel.mesh.visible && !rec.isHand) {
    rec.controller.updateMatrixWorld();
    const o = new THREE.Vector3().setFromMatrixPosition(rec.controller.matrixWorld);
    const d = new THREE.Vector3(0, 0, -1).applyQuaternion(rec.controller.getWorldQuaternion(new THREE.Quaternion()));
    const hit = new THREE.Raycaster(o, d).intersectObject(menuPanel.mesh)[0];
    if (hit?.uv) menuPress(hit.uv);
  }
}

// ---------- the body: what can touch a laser ----------
// With WebXR Body Tracking (Quest browser) every bone is checked; otherwise head, hands and an estimated torso.
const BONES = [
  ['hips', 'chest', 0.14, 'body'], ['chest', 'neck', 0.12, 'body'],
  ['left-arm-upper', 'left-arm-lower', 0.06, 'arm'], ['left-arm-lower', 'left-hand-wrist', 0.05, 'arm'],
  ['right-arm-upper', 'right-arm-lower', 0.06, 'arm'], ['right-arm-lower', 'right-hand-wrist', 0.05, 'arm'],
  ['chest', 'left-arm-upper', 0.07, 'shoulder'], ['chest', 'right-arm-upper', 0.07, 'shoulder'],
  ['hips', 'left-upper-leg', 0.09, 'leg'], ['left-upper-leg', 'left-lower-leg', 0.08, 'leg'], ['left-lower-leg', 'left-foot-ankle', 0.06, 'leg'], ['left-foot-ankle', 'left-foot-ball', 0.05, 'foot'],
  ['hips', 'right-upper-leg', 0.09, 'leg'], ['right-upper-leg', 'right-lower-leg', 0.08, 'leg'], ['right-lower-leg', 'right-foot-ankle', 0.06, 'leg'], ['right-foot-ankle', 'right-foot-ball', 0.05, 'foot'],
];
const FINGERTIPS = ['thumb-tip', 'index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip', 'wrist'];

function bodyParts(frame) {
  // returns { caps: [[p1, p2, r, name]], spheres: [[p, r, name]] } in world space
  const caps = [], spheres = [];
  camera.getWorldPosition(tmp);
  spheres.push([[tmp.x, tmp.y, tmp.z], 0.12, 'head']);
  const ref = renderer.xr.getReferenceSpace();
  const body = frame?.body;
  if (body && ref && frame.getPose) {
    const P = {};
    const get = (name) => {
      if (P[name] !== undefined) return P[name];
      const space = body.get(name);
      const pose = space ? frame.getPose(space, ref) : null;
      P[name] = pose ? rig.localToWorld(new THREE.Vector3(pose.transform.position.x, pose.transform.position.y, pose.transform.position.z)).toArray() : null;
      return P[name];
    };
    for (const [a, b, r, nm] of BONES) {
      const pa = get(a), pb = get(b);
      if (pa && pb) caps.push([pa, pb, r, nm]);
    }
    G.bodyTracking = caps.length > 6;
  } else G.bodyTracking = false;
  if (!G.bodyTracking) {
    // estimate: a torso under the head (legs cannot be seen without body tracking)
    caps.push([[tmp.x, tmp.y - 0.25, tmp.z], [tmp.x, Math.max(0.45, tmp.y - 0.8), tmp.z], 0.14, 'body']);
  }
  for (const rec of inputs) {
    if (!rec.source) continue;
    if (rec.isHand) {
      for (const j of FINGERTIPS) { const p = jointPos(rec, j, tmp2); if (p) spheres.push([p.toArray(), 0.015, 'hand']); }
    } else {
      rec.grip.getWorldPosition(tmp2);
      spheres.push([tmp2.toArray(), 0.05, 'hand']);
    }
  }
  return { caps, spheres };
}

// ---------- scanning ----------
function scanCheck(dt) {
  if (!['ready', 'hit', 'leg'].includes(G.phase)) { setProg(sensorA, 0); setProg(sensorB, 0); return; }
  let on = null;
  for (const s of [sensorA, sensorB]) {
    const pad = s.userData.pad.getWorldPosition(tmp);
    for (const rec of inputs) {
      if (!rec.source) continue;
      const p = rec.isHand ? jointPos(rec, 'middle-finger-metacarpal', tmp2) || jointPos(rec, 'wrist', tmp2) : rec.grip.getWorldPosition(tmp2);
      if (p && p.distanceTo(pad) < 0.16) on = s;
    }
    if (desktop.scan && Math.hypot(desktop.pos.x - s.position.x, desktop.pos.z - s.position.z) < 0.9) on = s;
  }
  if (on && on === G.scanFrom) G.scanHold += dt; else { G.scanHold = 0; G.scanFrom = on; }
  setProg(sensorA, on === sensorA ? G.scanHold / SCAN_TIME : 0);
  setProg(sensorB, on === sensorB ? G.scanHold / SCAN_TIME : 0);
  if (on && G.scanHold >= SCAN_TIME) {
    G.scanHold = -999; // wait until the hand leaves the pad
    onScan(on.userData.label);
  }
  if (!on) G.scanHold = 0;
}

// ---------- lasers each frame ----------
const p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
function updateLasers(dt, frame) {
  if (G.phase !== 'leg') return;
  const t = performance.now() / 1000 - G.legStart;
  camera.getWorldPosition(tmp);
  const fade = Math.min(1, t / GRACE);
  const body = t > GRACE ? bodyParts(frame) : null;
  let i = 0;
  for (const l of G.lasers) {
    for (const seg of beams(l, t, dt, tmp.y)) {
      toWorld(seg[0], p1); toWorld(seg[1], p2);
      placeBeam(beamMesh(i++), p1, p2, fade);
      if (!body) continue;
      const a = p1.toArray(), b = p2.toArray();
      for (const [c, r, nm] of body.spheres) if (distPointSeg(c, a, b) < r + BEAM_R) return onHit(nm);
      for (const [c1, c2, r, nm] of body.caps) if (distSegSeg(c1, c2, a, b) < r + BEAM_R) return onHit(nm);
    }
  }
  for (; i < beamPool.length; i++) if (beamPool[i]) beamPool[i].visible = false;
}

// ---------- panels ----------
function fmt(s) { const m = Math.floor(s / 60); return `${m}:${(s % 60).toFixed(1).padStart(4, '0')}`; }
function drawSensorPanels() {
  for (const s of [sensorA, sensorB]) {
    const { panel, label, color } = s.userData;
    panel.draw((c, W, H) => {
      c.fillStyle = 'rgba(10,10,18,0.82)';
      roundRect(c, 0, 0, W, H, 26); c.fill();
      c.fillStyle = color; c.font = '800 54px system-ui, sans-serif';
      c.fillText(`SENSOR ${label}`, 26, 62);
      c.fillStyle = '#fff'; c.font = '600 34px system-ui, sans-serif';
      const lt = G.levelStart && G.phase !== 'levelDone' ? performance.now() / 1000 - G.levelStart : 0;
      c.fillText(`Level ${G.level} · Run ${Math.min(G.run, runsFor(G.level))}/${runsFor(G.level)}`, 26, 116);
      c.fillStyle = '#c8c8da'; c.font = '30px system-ui, sans-serif';
      c.fillText(`${player} · ${fmt(lt)} · hits ${G.hits}`, 26, 160);
      let target = '';
      if (G.phase === 'ready') target = 'Scan your hand on A to start';
      if (G.phase === 'hit') target = `Back to ${G.leg === 0 ? 'A' : 'B'} and scan`;
      if (G.phase === 'leg') target = G.leg === 0 ? 'Go to B and scan' : 'Back to A and scan';
      c.fillStyle = (G.phase === 'leg' && ((G.leg === 0 && label === 'B') || (G.leg === 1 && label === 'A'))) || (G.phase === 'ready' && label === 'A') || (G.phase === 'hit' && label === (G.leg === 0 ? 'A' : 'B')) ? '#00ff9c' : '#8888a0';
      c.font = '600 32px system-ui, sans-serif';
      c.fillText(target, 26, 210);
      if (performance.now() < G.msgUntil) {
        c.fillStyle = G.phase === 'hit' ? '#ff3048' : '#ffd23c';
        c.font = '600 28px system-ui, sans-serif';
        wrapText(c, G.msg, W - 52).slice(0, 3).forEach((ln, k) => c.fillText(ln, 26, 260 + k * 34));
      } else if (!G.bodyTracking && renderer.xr.isPresenting) {
        c.fillStyle = '#8888a0'; c.font = '22px system-ui, sans-serif';
        c.fillText('Full-body tracking off: legs are not checked', 26, 330);
      }
    });
    // the panel sits above the plate on the wall, facing into the room
  }
}

// end-of-level menu (poke with your finger or point + trigger)
const menuPanel = new CanvasPanel(900, 600, 0.75, 0.5);
menuPanel.mesh.visible = false;
scene.add(menuPanel.mesh);
const MENU_BTNS = [
  { id: 'next', label: 'NEXT LEVEL', x: 40, y: 330, w: 400, h: 100 },
  { id: 'retry', label: 'RETRY', x: 460, y: 330, w: 400, h: 100 },
  { id: 'move', label: 'MOVE SENSORS', x: 40, y: 450, w: 400, h: 100 },
  { id: 'exit', label: 'NEXT PLAYER', x: 460, y: 450, w: 400, h: 100 },
];
function drawMenu() {
  menuPanel.draw((c, W, H) => {
    c.fillStyle = 'rgba(10,10,18,0.9)';
    roundRect(c, 0, 0, W, H, 30); c.fill();
    c.fillStyle = '#00ff9c'; c.font = '800 56px system-ui, sans-serif';
    c.fillText(G.phase === 'finished' ? 'YOU BEAT LASER MAZE!' : `LEVEL ${lastResult?.level ?? G.level} COMPLETE`, 40, 80);
    c.fillStyle = '#fff'; c.font = '36px system-ui, sans-serif';
    if (lastResult) c.fillText(`${player}: ${fmt(lastResult.time)} · ${lastResult.hits} hits${lastResult.record ? ' · NEW RECORD!' : ''}`, 40, 140);
    // local leaderboard for this level
    const lv = lastResult?.level ?? G.level;
    const board = Object.entries(save.players).filter(([, p]) => p.best?.[lv]).map(([n, p]) => [n, p.best[lv].time]).sort((a, b) => a[1] - b[1]).slice(0, 3);
    c.fillStyle = '#c8c8da'; c.font = '28px system-ui, sans-serif';
    board.forEach(([n, t], k) => c.fillText(`${k + 1}. ${n} — ${fmt(t)}`, 40, 200 + k * 38));
    for (const b of MENU_BTNS) {
      if (b.id === 'next' && G.phase === 'finished') continue;
      c.fillStyle = b.id === 'next' ? '#00b36e' : '#2b2b40';
      roundRect(c, b.x, b.y, b.w, b.h, 20); c.fill();
      c.fillStyle = '#fff'; c.font = '700 38px system-ui, sans-serif';
      const tw = c.measureText(b.label).width;
      c.fillText(b.label, b.x + (b.w - tw) / 2, b.y + 64);
    }
  });
}
function menuPress(uv) {
  const x = uv.x * 900, y = (1 - uv.y) * 600;
  const b = MENU_BTNS.find((k) => x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h);
  if (!b) return;
  beep(600, 0.08);
  menuAction(b.id);
}
function menuAction(id) {
  if (id === 'next' && G.phase !== 'finished') startLevel(G.level + 1);
  if (id === 'retry') startLevel(lastResult?.level ?? G.level);
  if (id === 'move') { G.phase = 'placeA'; sensorA.visible = sensorB.visible = false; hidePanels(); hideLasers(); say('Touch a wall and pinch / pull the trigger to place sensor A', 5); }
  if (id === 'exit') { renderer.xr.getSession()?.end(); exitToMenu(); }
}
function updateMenu() {
  const show = G.phase === 'levelDone' || G.phase === 'finished';
  if (show && !menuPanel.mesh.visible) {
    camera.getWorldPosition(tmp);
    const yaw = new THREE.Euler().setFromQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()), 'YXZ').y;
    menuPanel.mesh.position.set(tmp.x - Math.sin(yaw) * 0.7, tmp.y - 0.15, tmp.z - Math.cos(yaw) * 0.7);
    menuPanel.mesh.rotation.set(0, yaw, 0);
    drawMenu();
  }
  menuPanel.mesh.visible = show;
  if (!show) return;
  // finger poke
  menuPanel.mesh.updateMatrixWorld();
  const inv = new THREE.Matrix4().copy(menuPanel.mesh.matrixWorld).invert();
  for (const rec of inputs) {
    if (!rec.isHand || !rec.source) continue;
    const tip = jointPos(rec, 'index-finger-tip', tmp2);
    if (!tip) continue;
    const lp = tip.clone().applyMatrix4(inv);
    const inside = Math.abs(lp.x) < 0.375 && Math.abs(lp.y) < 0.25;
    if (inside && lp.z < 0.012 && lp.z > -0.05 && !rec.poking) { rec.poking = true; menuPress({ x: lp.x / 0.75 + 0.5, y: lp.y / 0.5 + 0.5 }); }
    if (!inside || lp.z > 0.03) rec.poking = false;
  }
}

// placement step (each frame)
function updatePlacement() {
  if (G.phase !== 'placeA' && G.phase !== 'placeB') { ghost.visible = false; return; }
  const p = placementPoint();
  ghost.visible = !!p;
  if (p) { ghost.position.copy(p); camera.getWorldPosition(tmp); ghost.lookAt(tmp.x, p.y, tmp.z); }
  // pinch with the right hand places the sensor
  for (const rec of inputs) {
    if (!rec.isHand || !rec.source || rec.handedness !== 'right') continue;
    const a = jointPos(rec, 'index-finger-tip', tmp), b = jointPos(rec, 'thumb-tip', tmp2);
    const pinching = a && b && a.distanceTo(b) < 0.02;
    if (pinching && !rec.pinch) placeHere();
    rec.pinch = pinching;
  }
}

// ---------- desktop test mode ----------
const desktop = { on: false, keys: new Set(), yaw: 0, pitch: 0, pos: new THREE.Vector3(0, 0, 1.2), crouch: false, scan: false };
window.addEventListener('keydown', (e) => {
  if (!desktop.on) return;
  desktop.keys.add(e.code);
  if (e.code === 'KeyC') desktop.crouch = !desktop.crouch;
  if (e.code === 'KeyN' && G.phase === 'levelDone') menuAction('next');
  if (e.code === 'KeyR' && (G.phase === 'levelDone' || G.phase === 'finished')) menuAction('retry');
});
window.addEventListener('keyup', (e) => desktop.keys.delete(e.code));
let drag = false;
renderer.domElement.addEventListener('pointerdown', () => { drag = true; });
window.addEventListener('pointerup', () => { drag = false; });
window.addEventListener('pointermove', (e) => {
  if (!desktop.on || !drag) return;
  desktop.yaw -= e.movementX * 0.004;
  desktop.pitch = Math.max(-1.3, Math.min(1.3, desktop.pitch - e.movementY * 0.004));
});
function desktopTick(dt) {
  if (!desktop.on) return;
  const k = desktop.keys, sp = 1.6 * dt;
  const f = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0), s = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
  desktop.pos.x += (-Math.sin(desktop.yaw) * f + Math.cos(desktop.yaw) * s) * sp;
  desktop.pos.z += (-Math.cos(desktop.yaw) * f - Math.sin(desktop.yaw) * s) * sp;
  desktop.scan = k.has('KeyE');
  camera.position.set(desktop.pos.x, desktop.crouch ? 0.95 : 1.6, desktop.pos.z);
  camera.rotation.set(desktop.pitch, desktop.yaw, 0, 'YXZ');
}

// ---------- loop ----------
const clock = new THREE.Clock();
let panelAcc = 0;
renderer.setAnimationLoop((time, frame) => {
  const dt = Math.min(0.05, clock.getDelta());
  desktopTick(dt);
  updatePlacement();
  scanCheck(dt);
  updateLasers(dt, frame);
  updateMenu();
  panelAcc += dt;
  if (panelAcc > 0.15 && sensorA.visible) { panelAcc = 0; drawSensorPanels(); }
  renderer.render(scene, camera);
});
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- start screen ----------
const menuEl = document.getElementById('menu');
const nameEl = document.getElementById('name');
const playBtn = document.getElementById('play');
const deskBtn = document.getElementById('desktop');
const infoEl = document.getElementById('info');
const levelEl = document.getElementById('level');
nameEl.value = player;
function refreshLevelSelect() {
  const p = save.players[nameEl.value.trim()] || { unlocked: 1 };
  levelEl.innerHTML = '';
  for (let i = 1; i <= p.unlocked; i++) {
    const o = document.createElement('option');
    o.value = i;
    o.textContent = `Level ${i} · ${typesFor(i).length} laser types · ${runsFor(i)} runs`;
    levelEl.appendChild(o);
  }
  levelEl.value = p.unlocked;
}
nameEl.addEventListener('input', refreshLevelSelect);
refreshLevelSelect();

function choosePlayer() {
  player = (nameEl.value || 'Player 1').trim().slice(0, 16);
  prof();
  save.last = player;
  store.save(save);
}
function exitToMenu() {
  G.phase = 'menu';
  hideLasers();
  menuPanel.mesh.visible = false;
  menuEl.style.display = '';
  desktop.on = false;
  refreshLevelSelect();
}

let xrMode = null;
(async () => {
  if (!navigator.xr) { infoEl.textContent = 'No WebXR here. Open this page in the Meta Quest browser. Desktop test mode still works.'; playBtn.disabled = true; return; }
  if (await navigator.xr.isSessionSupported('immersive-ar').catch(() => false)) { xrMode = 'immersive-ar'; playBtn.textContent = 'PLAY IN MIXED REALITY'; }
  else if (await navigator.xr.isSessionSupported('immersive-vr').catch(() => false)) { xrMode = 'immersive-vr'; playBtn.textContent = 'PLAY IN VR'; }
  else { playBtn.disabled = true; infoEl.textContent = 'This browser has no VR/MR. Desktop test mode still works.'; }
  if (new URLSearchParams(location.search).get('source') === 'pwa' && xrMode) startXR().catch(() => {});
})();

async function startXR() {
  choosePlayer();
  const session = await navigator.xr.requestSession(xrMode, { optionalFeatures: ['local-floor', 'hand-tracking', 'body-tracking'] });
  renderer.xr.setSession(session);
  virtualRoom.visible = xrMode !== 'immersive-ar';
  scene.background = xrMode === 'immersive-ar' ? null : new THREE.Color('#101018');
  menuEl.style.display = 'none';
  G.phase = 'placeA';
  sensorA.visible = sensorB.visible = false;
  hidePanels();
  hideLasers();
  G.wantLevel = Number(levelEl.value) || 1;
  say('Touch a wall and pinch / pull the trigger to place sensor A', 6);
  session.addEventListener('end', exitToMenu);
}
playBtn.addEventListener('click', () => startXR().catch((e) => { infoEl.textContent = `Could not start: ${e.message}`; }));
deskBtn.addEventListener('click', () => {
  choosePlayer();
  desktop.on = true;
  menuEl.style.display = 'none';
  scene.background = new THREE.Color('#101018');
  virtualRoom.visible = true;
  A.set(0, 1.2, 0.6); B.set(0, 1.2, -5.4);
  setCorridor();
  desktop.pos.set(0.3, 0, 0.1);
  startLevel(Number(levelEl.value) || 1);
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

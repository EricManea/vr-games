// Laws of the Universe — WebXR game (Quest 3 + any WebXR headset, desktop for testing).
import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';
import { CONFIG } from './config.js';
import { BASE, computeRules, clampToAllowed, keywordParse, findConflict, isFrozen, targetsButton, isOffensive, sanitizeLaw } from './laws.js';
import { LocalNet, OnlineNet, randomName } from './net.js';
import { CanvasPanel, Keyboard3D, roundRect, wrapText } from './ui.js';

// ---------- tuning ----------
const LOBBY_COUNTDOWN = 20000;
const LAW_INTERVAL = 60000;
const LAW_WRITE_TIME = 30000;
const END_SCREEN = 12000;
const GIVEUP_HOLD = 1.0; // seconds
const EYE = 1.6;
const MAX_PLAYERS = 20; // free plan: 2-20 players per universe

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#05030f');
scene.fog = new THREE.FogExp2('#05030f', 0);
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 400);
camera.position.set(0, EYE, 0);

const rig = new THREE.Group(); // the player: move this to move the player
rig.add(camera);
scene.add(rig);

const hemi = new THREE.HemisphereLight('#b9b2ff', '#1a1030', 1.1);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#ffffff', 1.2);
sun.position.set(5, 12, 4);
scene.add(sun);

// stars
{
  const g = new THREE.BufferGeometry();
  const n = 2500, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(150 + Math.random() * 100);
    pos.set([v.x, Math.abs(v.y) * 0.9 + 5, v.z], i * 3);
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffffff', size: 0.7, sizeAttenuation: true, fog: false })));
  const planet = new THREE.Mesh(new THREE.SphereGeometry(18, 48, 32), new THREE.MeshStandardMaterial({ color: '#3b2a8f', emissive: '#1a0f4a', roughness: 1, fog: false }));
  planet.position.set(-70, 30, -110);
  scene.add(planet);
}

// arena
const arena = new THREE.Group();
scene.add(arena);
const platform = new THREE.Mesh(
  new THREE.CylinderGeometry(BASE.radius, BASE.radius * 0.6, 1.2, 96),
  new THREE.MeshStandardMaterial({ color: '#2a2450', roughness: 0.85, metalness: 0.1 }),
);
platform.position.y = -0.6;
arena.add(platform);
const rim = new THREE.Mesh(new THREE.TorusGeometry(BASE.radius, 0.06, 8, 128), new THREE.MeshBasicMaterial({ color: '#8f7bff' }));
rim.rotation.x = Math.PI / 2;
arena.add(rim);
const grid = new THREE.PolarGridHelper(BASE.radius, 12, 6, 96, '#4b3f9a', '#3a3170');
grid.position.y = 0.002;
arena.add(grid);
let zoneMesh = null;
const zoneMat = new THREE.MeshBasicMaterial({ color: '#ff2a4f', transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false });

// ---------- input: controllers + hands ----------
const ctrlFactory = new XRControllerModelFactory();
const handFactory = new XRHandModelFactory();
const inputs = []; // per index: {controller, grip, hand, handedness, isHand}
for (let i = 0; i < 2; i++) {
  const controller = renderer.xr.getController(i);
  const grip = renderer.xr.getControllerGrip(i);
  grip.add(ctrlFactory.createControllerModel(grip));
  const hand = renderer.xr.getHand(i);
  const handModel = handFactory.createHandModel(hand, 'mesh');
  hand.add(handModel);
  const ray = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]), new THREE.LineBasicMaterial({ color: '#c9c0ff' }));
  ray.scale.z = 2;
  ray.visible = false;
  controller.add(ray);
  rig.add(controller, grip, hand);
  const rec = { controller, grip, hand, handModel, ray, handedness: null, isHand: false, source: null, pinch: false, pinchStart: null, turnArmed: true, poking: false, lastY: null, vy: 0 };
  controller.addEventListener('connected', (e) => { rec.handedness = e.data.handedness; rec.isHand = !!e.data.hand; rec.source = e.data; });
  controller.addEventListener('disconnected', () => { rec.handedness = null; rec.source = null; });
  controller.addEventListener('selectstart', () => onSelect(rec));
  inputs.push(rec);
}
const byHand = (h) => inputs.find((r) => r.handedness === h && r.source);

// ---------- panels ----------
const skyBoard = new CanvasPanel(1600, 900, 32, 18);
skyBoard.mesh.position.set(0, 14, -34);
skyBoard.mesh.material.fog = false;
scene.add(skyBoard.mesh);

const hud = new CanvasPanel(900, 520, 0.9, 0.52);
hud.mesh.material.depthTest = false;
hud.mesh.renderOrder = 10;
scene.add(hud.mesh);
const hudTarget = new THREE.Object3D();
camera.add(hudTarget);
hudTarget.position.set(0, -0.32, -1.25);

const keyboard = new Keyboard3D((text) => submitLaw(text));
keyboard.mesh.visible = false;
scene.add(keyboard.mesh);

// give-up button (on left wrist)
const giveUp = new THREE.Group();
const gBase = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.012, 32), new THREE.MeshStandardMaterial({ color: '#222' }));
const gCap = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.014, 32), new THREE.MeshStandardMaterial({ color: '#ff1d3d', emissive: '#7a0012' }));
gCap.position.y = 0.01;
const gRing = new THREE.Mesh(new THREE.RingGeometry(0.03, 0.038, 48, 1, 0, 0.0001), new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide }));
gRing.rotation.x = -Math.PI / 2;
gRing.position.y = 0.02;
giveUp.add(gBase, gCap, gRing);
scene.add(giveUp);
giveUp.visible = false;

// ---------- state ----------
let net = null;
let state = { phase: 'lobby', round: 0, alive: [], laws: [], lawmaker: null, lawDeadline: 0, nextLawAt: 0, countdownEnd: 0, endAt: 0, winner: null, feed: [] };
let clockOffset = 0; // leader time - my time
const now = () => Date.now() + clockOffset;
let rules = computeRules([]);
let lastRulesKey = '';
let myTurnHandled = null;
let lawPending = false;
let vy = 0;
let flashMsg = '', flashUntil = 0;
let giveHold = 0;
let mode = 'menu'; // menu | desktop | xr
const remotes = new Map(); // id -> avatar
const bots = new Map(); // offline bots: id -> {x,z,dir,quitAt}

function flash(msg) {
  if (performance.now() < flashUntil - 800 && flashMsg === msg) return;
  flashMsg = msg;
  flashUntil = performance.now() + 1600;
}
const meAlive = () => state.phase === 'playing' && state.alive.includes(net?.myId);
const nameOf = (id) => net?.players.get(id)?.name || 'Someone';

// ---------- avatars ----------
function colorFor(id) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return new THREE.Color().setHSL(h / 360, 0.7, 0.6);
}
function makeLabel(text) {
  const p = new CanvasPanel(512, 96, 0.8, 0.15);
  p.draw((c, W, H) => {
    c.font = '600 46px system-ui, sans-serif';
    const tw = c.measureText(text).width;
    c.fillStyle = 'rgba(0,0,0,0.55)';
    roundRect(c, (W - tw) / 2 - 18, 10, tw + 36, 76, 30); c.fill();
    c.fillStyle = '#fff';
    c.fillText(text, (W - tw) / 2, 64);
  });
  return p.mesh;
}
function getAvatar(id) {
  let a = remotes.get(id);
  if (a) return a;
  const col = colorFor(id);
  const g = new THREE.Group();
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 16), new THREE.MeshStandardMaterial({ color: col, roughness: 0.4 }));
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.07, 0.06), new THREE.MeshStandardMaterial({ color: '#0b0b18', roughness: 0.2 }));
  visor.position.set(0, 0.02, -0.14);
  head.add(visor);
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.6, 6, 16), new THREE.MeshStandardMaterial({ color: col, roughness: 0.7, transparent: true, opacity: 0.85 }));
  const label = makeLabel(nameOf(id));
  const handMat = new THREE.MeshStandardMaterial({ color: col });
  const lh = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), handMat);
  const rh = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), handMat);
  g.add(head, body, label);
  scene.add(g, lh, rh);
  a = { g, head, body, label, lh, rh, target: new THREE.Vector3(), ry: 0, hands: null, seen: 0, x: 0, z: 0 };
  remotes.set(id, a);
  return a;
}
function removeAvatar(id) {
  const a = remotes.get(id);
  if (!a) return;
  scene.remove(a.g, a.lh, a.rh);
  remotes.delete(id);
}

// ---------- world reacting to laws ----------
function applyRulesToWorld() {
  const key = JSON.stringify(state.laws.map((l) => [l.type, l.params]));
  if (key === lastRulesKey) return;
  lastRulesKey = key;
  rules = computeRules(state.laws);
  const s = rules.radius / BASE.radius;
  platform.scale.set(s, 1, s);
  rim.scale.set(s, s, 1);
  grid.scale.set(s, 1, s);
  if (zoneMesh) { arena.remove(zoneMesh); zoneMesh.geometry.dispose(); zoneMesh = null; }
  const R = rules.radius;
  let geo = null;
  if (rules.zone === 'center') geo = new THREE.CircleGeometry(R * 0.35, 64);
  if (rules.zone === 'edge') geo = new THREE.RingGeometry(R * 0.7, R, 96);
  if (rules.zone === 'north_half') geo = new THREE.CircleGeometry(R, 64, 0, Math.PI);
  if (rules.zone === 'south_half') geo = new THREE.CircleGeometry(R, 64, Math.PI, Math.PI);
  if (rules.zone === 'east_half') geo = new THREE.CircleGeometry(R, 64, -Math.PI / 2, Math.PI);
  if (rules.zone === 'west_half') geo = new THREE.CircleGeometry(R, 64, Math.PI / 2, Math.PI);
  if (geo) {
    zoneMesh = new THREE.Mesh(geo, zoneMat);
    zoneMesh.rotation.x = -Math.PI / 2; // circle +y maps to -z (north)
    zoneMesh.position.y = 0.01;
    arena.add(zoneMesh);
  }
  const sky = new THREE.Color(rules.sky);
  scene.background = sky;
  scene.fog.color.copy(sky);
  scene.fog.density = rules.fog * 0.12;
  hemi.intensity = 1.1 * (1 - rules.darkness * 0.85);
  sun.intensity = 1.2 * (1 - rules.darkness * 0.9);
  rig.scale.setScalar(rules.playerScale);
  for (const a of remotes.values()) a.g.scale.setScalar(rules.playerScale);
  drawSky();
}

function drawSky() {
  skyBoard.draw((c, W) => {
    c.textAlign = 'center';
    c.fillStyle = '#ffffff';
    c.font = '800 96px system-ui, sans-serif';
    c.fillText('LAWS OF THE UNIVERSE', W / 2, 110);
    c.font = '600 46px system-ui, sans-serif';
    if (!state.laws.length) {
      c.fillStyle = '#b8b0ff';
      c.fillText(state.phase === 'playing' ? 'The universe has no laws... yet.' : 'Waiting for the next round', W / 2, 220);
    }
    let y = 210;
    const shown = state.laws.slice(-9);
    const offset = state.laws.length - shown.length;
    shown.forEach((l, i) => {
      c.fillStyle = i === shown.length - 1 ? '#ffe066' : '#e6e1ff';
      c.font = '600 44px system-ui, sans-serif';
      const line = `LAW #${offset + i + 1}: ${l.summary}`;
      for (const ln of wrapText(c, line, W - 120).slice(0, 2)) { c.fillText(ln, W / 2, y); y += 52; }
      c.fillStyle = '#9a93c9';
      c.font = '30px system-ui, sans-serif';
      c.fillText(`by ${l.author || 'someone'}`, W / 2, y - 12);
      y += 34;
    });
    if (state.phase === 'ended' && state.winner) {
      c.fillStyle = '#ffe066';
      c.font = '800 80px system-ui, sans-serif';
      c.fillText(`${state.winner} WINS THE UNIVERSE`, W / 2, 860);
    }
    c.textAlign = 'left';
  });
}

function drawHud() {
  const t = now();
  hud.draw((c, W, H) => {
    c.fillStyle = 'rgba(8,6,24,0.72)';
    roundRect(c, 0, 0, W, H, 30); c.fill();
    c.fillStyle = '#fff';
    c.font = '700 40px system-ui, sans-serif';
    let title = '', sub = '';
    if (!net) { title = 'Connecting…'; }
    else if (state.phase === 'lobby') {
      const n = net.players.size;
      title = n < 2 ? 'Waiting for players…' : `Round starts in ${Math.max(0, Math.ceil((state.countdownEnd - t) / 1000))}s`;
      sub = `${n} in the universe${net.online ? '' : ' (offline test with bots)'}`;
    } else if (state.phase === 'playing') {
      const alive = state.alive.length;
      title = meAlive() ? `${alive} still in the universe` : `Spectating · ${alive} left`;
      if (state.lawmaker) {
        sub = state.lawmaker === net.myId ? 'YOU write the next law!' : `${nameOf(state.lawmaker)} is writing a law… ${Math.max(0, Math.ceil((state.lawDeadline - t) / 1000))}s`;
      } else if (rules.frozen) sub = 'Laws are frozen forever.';
      else sub = `Next law in ${Math.max(0, Math.ceil((state.nextLawAt - t) / 1000))}s`;
    } else if (state.phase === 'ended') {
      title = state.winner ? `${state.winner} wins!` : 'Round over';
      sub = 'New round soon';
    }
    c.fillText(title, 30, 64);
    c.fillStyle = '#c9c0ff';
    c.font = '32px system-ui, sans-serif';
    c.fillText(sub, 30, 112);
    if (meAlive()) {
      c.fillStyle = '#ff6b81';
      c.font = '26px system-ui, sans-serif';
      c.fillText(mode === 'desktop' ? 'Hold G for 1s to GIVE UP' : 'Hold the red button on your left wrist to GIVE UP', 30, 156);
    }
    c.fillStyle = '#e6e1ff';
    c.font = '26px system-ui, sans-serif';
    let y = 214;
    for (const f of state.feed.slice(-6)) {
      for (const ln of wrapText(c, f, W - 60).slice(0, 2)) { c.fillText(ln, 30, y); y += 34; }
    }
    if (performance.now() < flashUntil) {
      c.fillStyle = 'rgba(255,40,70,0.92)';
      roundRect(c, 20, H - 90, W - 40, 70, 20); c.fill();
      c.fillStyle = '#fff';
      c.font = '700 34px system-ui, sans-serif';
      c.fillText(flashMsg, 40, H - 44);
    }
  });
}

// ---------- leader: runs the round ----------
let lastStateSend = 0;
let lastStateJson = '';
function addFeed(s, text) { s.feed = [...s.feed, text].slice(-8); }

function leaderTick() {
  if (!net || !net.isLeader()) return;
  const t = Date.now();
  const s = structuredClone(state);
  const present = [...net.players.keys()];
  if (s.phase === 'lobby') {
    if (present.length >= 2) {
      if (!s.countdownEnd) s.countdownEnd = t + LOBBY_COUNTDOWN;
      if (t >= s.countdownEnd) {
        s.phase = 'playing';
        s.round += 1;
        s.alive = present.slice(0, MAX_PLAYERS);
        s.laws = [];
        s.lawmaker = null;
        s.winner = null;
        s.feed = [];
        let next = Math.ceil(t / LAW_INTERVAL) * LAW_INTERVAL;
        if (next - t < 15000) next += LAW_INTERVAL;
        s.nextLawAt = next;
        addFeed(s, `Round ${s.round} begins with ${present.length} players.`);
        for (const id of present) if (net.players.get(id)?.bot) bots.set(id, { x: (Math.random() - 0.5) * 16, z: (Math.random() - 0.5) * 16, dir: Math.random() * 6.28, quitAt: t + 70000 + Math.random() * 200000 });
      }
    } else s.countdownEnd = 0;
  } else if (s.phase === 'playing') {
    const gone = s.alive.filter((id) => !net.players.has(id));
    for (const id of gone) addFeed(s, `${nameOf(id)} left the universe.`);
    s.alive = s.alive.filter((id) => net.players.has(id));
    if (s.lawmaker && (!s.alive.includes(s.lawmaker) || t > s.lawDeadline)) {
      addFeed(s, `${nameOf(s.lawmaker)} wrote no law in time.`);
      s.lawmaker = null;
    }
    if (!s.lawmaker && t >= s.nextLawAt && s.alive.length > 1) {
      s.nextLawAt += LAW_INTERVAL;
      if (!isFrozen(s.laws)) {
        s.lawmaker = s.alive[Math.floor(Math.random() * s.alive.length)];
        s.lawDeadline = t + LAW_WRITE_TIME;
      }
    }
    if (s.alive.length <= 1) {
      s.phase = 'ended';
      s.winner = s.alive.length ? nameOf(s.alive[0]) : null;
      s.lawmaker = null;
      s.endAt = t + END_SCREEN;
      addFeed(s, s.winner ? `${s.winner} is the last one. Victory!` : 'Nobody survived.');
    }
  } else if (s.phase === 'ended' && t >= s.endAt) {
    s.phase = 'lobby';
    s.countdownEnd = 0;
    s.laws = [];
    s.alive = [];
    bots.forEach((b) => { b.quitAt = Infinity; });
  }
  publishState(s);
}

function publishState(s, force = false) {
  const json = JSON.stringify(s);
  const t = Date.now();
  if (json !== lastStateJson || force || t - lastStateSend > 2000) {
    lastStateJson = json;
    lastStateSend = t;
    net.send({ t: 'state', s, now: t, from: net.myId });
  }
}

function leaderHandle(msg) {
  const s = structuredClone(state);
  if (msg.t === 'giveup' && s.phase === 'playing' && s.alive.includes(msg.id)) {
    s.alive = s.alive.filter((x) => x !== msg.id);
    if (s.lawmaker === msg.id) s.lawmaker = null;
    addFeed(s, `${nameOf(msg.id)} pressed the button and left. ${s.alive.length} remain.`);
    publishState(s, true);
  }
  if (msg.t === 'law' && s.phase === 'playing' && s.lawmaker === msg.by) {
    s.lawmaker = null;
    const law = sanitizeLaw(msg.law, msg.law?.text);
    const conflict = law && findConflict(law, s.laws);
    if (!law || isFrozen(s.laws)) addFeed(s, 'The universe refuses that law.');
    else if (conflict) addFeed(s, `The universe refuses ${nameOf(msg.by)}'s law: it contradicts LAW #${s.laws.indexOf(conflict) + 1}.`);
    else {
      s.laws = [...s.laws, { ...law, author: nameOf(msg.by) }];
      addFeed(s, `NEW LAW #${s.laws.length}: ${law.summary}`);
    }
    publishState(s, true);
  }
  if (msg.t === 'lawfail' && s.lawmaker === msg.by) {
    s.lawmaker = null;
    addFeed(s, `The universe refused ${nameOf(msg.by)}'s law: ${msg.reason}`);
    publishState(s, true);
  }
}

// ---------- messages ----------
function handleMessage(msg) {
  if (!msg || !net) return;
  if (msg.t === 'state') {
    if (msg.from !== net.leaderId() && msg.from !== net.myId) return; // ignore stale leaders
    clockOffset = msg.from === net.myId ? 0 : msg.now - Date.now();
    const wasAlive = meAlive();
    state = msg.s;
    applyRulesToWorld();
    drawSky();
    if (wasAlive && !meAlive() && state.phase === 'playing') flash('You left the universe. Spectating.');
    for (const id of [...remotes.keys()]) if (!net.players.has(id) || (state.phase === 'playing' && !state.alive.includes(id))) removeAvatar(id);
    return;
  }
  if (msg.t === 'pos') {
    if (msg.id === net.myId) return;
    if (state.phase === 'playing' && !state.alive.includes(msg.id)) return;
    const a = getAvatar(msg.id);
    a.target.set(msg.p[0], msg.p[1], msg.p[2]);
    a.ry = msg.ry;
    a.hands = msg.h || null;
    a.seen = performance.now();
    a.x = msg.p[0]; a.z = msg.p[2];
    return;
  }
  if (net.isLeader()) leaderHandle(msg);
}

// ---------- writing a law ----------
async function submitLaw(text) {
  if (lawPending || state.lawmaker !== net.myId) return;
  lawPending = true;
  keyboard.mesh.visible = false;
  flash('The universe is thinking…');
  let res = null;
  const laws = state.laws.map(({ type, params, text: tx }) => ({ type, params, text: tx }));
  try {
    const r = await fetch('/api/law', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, laws }) });
    if (r.ok) res = await r.json();
  } catch { /* offline: use keyword backup */ }
  if (!res) res = localJudge(text, laws);
  if (res.ok) net.send({ t: 'law', by: net.myId, law: res.law });
  else { net.send({ t: 'lawfail', by: net.myId, reason: res.reason }); flash(res.reason); }
  lawPending = false;
}
function localJudge(text, laws) {
  if (isOffensive(text)) return { ok: false, reason: 'The universe refuses that law.' };
  if (targetsButton(text)) return { ok: false, reason: 'No law can touch the GIVE UP button.' };
  const law = keywordParse(text);
  const c = findConflict(law, laws);
  if (c) return { ok: false, reason: `Contradicts LAW #${laws.indexOf(c) + 1}.` };
  return { ok: true, law };
}

function updateLawmaker() {
  const mine = state.phase === 'playing' && state.lawmaker === net.myId && meAlive();
  const turnKey = mine ? `${state.round}-${state.lawDeadline}` : null;
  if (mine && myTurnHandled !== turnKey) {
    myTurnHandled = turnKey;
    keyboard.reset();
    keyboard.mesh.visible = true;
    // place it in front of the player, below eye level, tilted toward them
    const p = new THREE.Vector3(), q = new THREE.Quaternion();
    camera.getWorldPosition(p);
    camera.getWorldQuaternion(q);
    const yaw = new THREE.Euler().setFromQuaternion(q, 'YXZ').y;
    const s = rules.playerScale;
    keyboard.mesh.position.set(p.x - Math.sin(yaw) * 0.5 * s, p.y - 0.38 * s, p.z - Math.cos(yaw) * 0.5 * s);
    keyboard.mesh.rotation.set(-0.6, yaw, 0, 'YXZ');
    keyboard.mesh.scale.setScalar(s);
    flash('YOU write the next law!');
  }
  if (!mine && keyboard.mesh.visible && !lawPending) keyboard.mesh.visible = false;
  if (mine && keyboard.mesh.visible) {
    const left = Math.max(0, Math.ceil((state.lawDeadline - now()) / 1000));
    if (left !== keyboard._lastLeft) { keyboard._lastLeft = left; keyboard.redraw(left); }
  }
}

// ---------- giving up ----------
function doGiveUp() {
  if (!meAlive()) return;
  net.send({ t: 'giveup', id: net.myId });
  keyboard.mesh.visible = false;
  flash('You pressed the button. You are out.');
}

// ---------- local movement with law enforcement ----------
const tmpV = new THREE.Vector3();
const headW = new THREE.Vector3();
const keys = new Set();
let yawDesk = 0, pitchDesk = 0;

function others() {
  const out = [];
  for (const [id, a] of remotes) if (state.alive.includes(id)) out.push({ x: a.x, z: a.z });
  return out;
}

function tryMove(dx, dz) {
  // dx/dz are world-space deltas the player TRIES to make
  camera.getWorldPosition(headW);
  const enforce = meAlive();
  const tx = headW.x + dx, tz = headW.z + dz;
  if (!enforce) { rig.position.x += dx; rig.position.z += dz; return; }
  const [nx, nz, changed] = clampToAllowed(tx, tz, rules, others());
  rig.position.x += nx - headW.x;
  rig.position.z += nz - headW.z;
  if (changed && (Math.abs(dx) + Math.abs(dz)) > 0.0005) flash('The law forbids it.');
}

function enforceHead() {
  // physical walking in the room is also bound by the laws
  if (!meAlive()) return;
  camera.getWorldPosition(headW);
  const [nx, nz, changed] = clampToAllowed(headW.x, headW.z, rules, others());
  if (changed) { rig.position.x += nx - headW.x; rig.position.z += nz - headW.z; }
}

function tryJump() {
  if (!meAlive() && state.phase === 'playing') return;
  if (!rules.canJump) { flash('The law forbids jumping.'); return; }
  if (rig.position.y <= rules.minHeight + 0.01) vy = BASE.jump * rules.jumpScale;
}

function tryTurn(angle) {
  if (!rules.canTurn && meAlive()) { flash('The law forbids turning.'); return; }
  // rotate rig around the head position
  camera.getWorldPosition(headW);
  rig.position.sub(headW);
  rig.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
  rig.position.add(headW);
  rig.rotateY(angle);
}

function physics(dt) {
  const g = BASE.gravity * Math.max(rules.gravityScale, 0);
  vy -= g * dt;
  rig.position.y += vy * dt;
  if (rig.position.y > 25) { rig.position.y = 25; vy = Math.min(vy, 0); }
  const floor = meAlive() ? rules.minHeight : 0;
  if (rig.position.y < floor) { rig.position.y = floor; vy = Math.max(0, vy); }
}

function headYaw() {
  const q = new THREE.Quaternion();
  camera.getWorldQuaternion(q);
  return new THREE.Euler().setFromQuaternion(q, 'YXZ').y;
}

function moveFromInput(fx, fz, dt) {
  // fx = strafe (-1..1), fz = forward (-1..1)
  const mag = Math.hypot(fx, fz);
  if (mag < 0.15) return;
  if (meAlive() && rules.speedScale <= 0.001) { flash('The law forbids moving.'); return; }
  const speed = BASE.speed * (meAlive() ? rules.speedScale : 1.5) * rules.playerScale;
  const yaw = headYaw();
  const dx = (Math.cos(yaw) * fx - Math.sin(yaw) * fz) * speed * dt;
  const dz = (-Math.sin(yaw) * fx - Math.cos(yaw) * fz) * speed * dt;
  tryMove(dx, dz);
}

// XR input each frame
const jW = new THREE.Vector3(), tW = new THREE.Vector3(), localTmp = new THREE.Vector3();
function jointPos(rec, name, out) {
  const j = rec.hand?.joints?.[name];
  if (!j || !j.visible) return null;
  return j.getWorldPosition(out);
}
function handBlocked(rec) {
  if (!meAlive()) return false;
  const p = jointPos(rec, 'wrist', jW);
  if (!p) return false;
  camera.getWorldPosition(headW);
  if (rules.handsNoRaise && p.y > headW.y + 0.05) return true;
  return false;
}

function xrInput(dt) {
  const session = renderer.xr.getSession();
  if (!session) return;
  let moveX = 0, moveZ = 0;
  const L = byHand('left'), R = byHand('right');
  for (const rec of inputs) {
    if (!rec.source) continue;
    const gp = rec.source.gamepad;
    rec.ray.visible = !rec.isHand && keyboard.mesh.visible;
    if (!rec.isHand && gp) {
      const ax = gp.axes[2] || 0, ay = gp.axes[3] || 0;
      if (rec.handedness === 'left') { moveX += ax; moveZ += -ay; }
      if (rec.handedness === 'right') {
        if (Math.abs(ax) > 0.7 && rec.turnArmed) { tryTurn(ax > 0 ? -Math.PI / 6 : Math.PI / 6); rec.turnArmed = false; }
        if (Math.abs(ax) < 0.3) rec.turnArmed = true;
        const a = gp.buttons[4]?.pressed;
        if (a && !rec.aWas) tryJump();
        rec.aWas = a;
      }
    }
    if (rec.isHand) {
      // hand visibility = law "hands cannot be raised / cannot touch"
      rec.handModel.visible = !handBlocked(rec);
      const tip = jointPos(rec, 'index-finger-tip', tW);
      const thumb = tip ? jointPos(rec, 'thumb-tip', jW) : null;
      const pinching = tip && thumb ? tip.distanceTo(thumb) < 0.022 : false;
      if (pinching && !rec.pinch) {
        rec.pinchStart = rig.worldToLocal(tip.clone());
      }
      if (pinching && rec.pinchStart && !keyboard.mesh.visible) {
        rig.worldToLocal(localTmp.copy(tip));
        const ox = localTmp.x - rec.pinchStart.x, oz = localTmp.z - rec.pinchStart.z;
        if (rec.handedness === 'left') {
          const k = (v) => (Math.abs(v) < 0.03 ? 0 : Math.max(-1, Math.min(1, v / 0.1)));
          // offsets are in rig space; convert to head-relative forward/strafe
          const yawRig = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ').y;
          const fx = Math.cos(yawRig) * ox - Math.sin(yawRig) * oz;
          const fz = -Math.sin(yawRig) * ox - Math.cos(yawRig) * oz;
          moveX += k(fx); moveZ += k(fz);
        } else if (rec.handedness === 'right') {
          if (Math.abs(ox) > 0.08 && rec.turnArmed) { tryTurn(ox > 0 ? -Math.PI / 6 : Math.PI / 6); rec.turnArmed = false; }
          if (Math.abs(ox) < 0.03) rec.turnArmed = true;
        }
      }
      if (!pinching) { rec.pinchStart = null; rec.turnArmed = true; }
      rec.pinch = pinching;
      // vertical speed of the wrist, for the "raise both hands" jump
      const w = jointPos(rec, 'wrist', jW);
      if (w) { rec.vy = rec.lastY != null ? (w.y - rec.lastY) / Math.max(dt, 1e-3) : 0; rec.lastY = w.y; }
    }
  }
  if (L?.isHand && R?.isHand && L.vy > 1.6 && R.vy > 1.6) {
    if (!(meAlive() && rules.handsNoRaise)) tryJump(); else flash('The law forbids raising your hands.');
  }
  // hands cannot touch each other
  if (meAlive() && rules.handsNoTouch && L?.isHand && R?.isHand) {
    const a = jointPos(L, 'wrist', jW), b = jointPos(R, 'wrist', tW);
    if (a && b && a.distanceTo(b) < 0.14) { L.handModel.visible = false; R.handModel.visible = false; flash('The law forbids touching hands.'); }
  }
  moveFromInput(Math.max(-1, Math.min(1, moveX)), Math.max(-1, Math.min(1, moveZ)), dt);
  pokeKeyboard();
  updateGiveUpXR(dt, L, R);
}

// keyboard: controller ray (trigger) and finger poke
const raycaster = new THREE.Raycaster();
function onSelect(rec) {
  if (!keyboard.mesh.visible || rec.isHand) return;
  rec.controller.updateMatrixWorld();
  const o = new THREE.Vector3().setFromMatrixPosition(rec.controller.matrixWorld);
  const d = new THREE.Vector3(0, 0, -1).applyQuaternion(rec.controller.getWorldQuaternion(new THREE.Quaternion()));
  raycaster.set(o, d);
  const hit = raycaster.intersectObject(keyboard.mesh)[0];
  if (hit?.uv) keyboard.press(keyboard.keyAtUV(hit.uv)?.k);
}
function pokeKeyboard() {
  if (!keyboard.mesh.visible) return;
  keyboard.mesh.updateMatrixWorld();
  const inv = new THREE.Matrix4().copy(keyboard.mesh.matrixWorld).invert();
  for (const rec of inputs) {
    if (!rec.isHand || !rec.source || !rec.handModel.visible) continue;
    const tip = jointPos(rec, 'index-finger-tip', tW);
    if (!tip) continue;
    const lp = tip.clone().applyMatrix4(inv);
    const w = 0.62, h = keyboard.panel.mH;
    const inside = Math.abs(lp.x) < w / 2 && Math.abs(lp.y) < h / 2;
    if (inside && lp.z < 0.012 && lp.z > -0.04 && !rec.poking) {
      rec.poking = true;
      keyboard.press(keyboard.keyAtUV({ x: lp.x / w + 0.5, y: lp.y / h + 0.5 })?.k);
    }
    if (!inside || lp.z > 0.03) rec.poking = false;
  }
}

// give-up button on the left wrist (controller or hand)
const btnW = new THREE.Vector3();
function updateGiveUpXR(dt, L, R) {
  giveUp.visible = meAlive() && !!L;
  if (!giveUp.visible) { giveHold = 0; setRing(0); return; }
  let anchor = null;
  if (L.isHand) {
    const wrist = L.hand.joints?.wrist;
    if (wrist?.visible) anchor = wrist;
  } else anchor = L.grip;
  if (!anchor) { giveUp.visible = false; return; }
  anchor.updateMatrixWorld();
  giveUp.position.set(0, L.isHand ? 0.035 : 0.03, L.isHand ? 0.03 : 0.06).applyMatrix4(anchor.matrixWorld);
  giveUp.quaternion.copy(anchor.getWorldQuaternion(new THREE.Quaternion()));
  giveUp.scale.setScalar(rules.playerScale);
  giveUp.getWorldPosition(btnW);
  let presser = null;
  if (R?.isHand) presser = jointPos(R, 'index-finger-tip', tW);
  else if (R) presser = R.grip.getWorldPosition(tW);
  const pressing = presser && presser.distanceTo(btnW) < 0.05 * rules.playerScale;
  holdGiveUp(pressing, dt);
}
function holdGiveUp(pressing, dt) {
  giveHold = pressing ? giveHold + dt : 0;
  setRing(giveHold / GIVEUP_HOLD);
  if (giveHold >= GIVEUP_HOLD) { giveHold = 0; doGiveUp(); }
}
function setRing(f) {
  const a = Math.max(0.0001, Math.min(1, f) * Math.PI * 2);
  gRing.geometry.dispose();
  gRing.geometry = new THREE.RingGeometry(0.03, 0.038, 48, 1, 0, a);
}

// desktop test controls
function desktopInput(dt) {
  if (mode !== 'desktop') return;
  let fx = 0, fz = 0;
  if (!keyboard.mesh.visible) {
    if (keys.has('KeyW')) fz += 1;
    if (keys.has('KeyS')) fz -= 1;
    if (keys.has('KeyA')) fx -= 1;
    if (keys.has('KeyD')) fx += 1;
  }
  camera.rotation.set(pitchDesk, 0, 0, 'YXZ');
  moveFromInput(fx, fz, dt);
  holdGiveUp(keys.has('KeyG') && !keyboard.mesh.visible && meAlive(), dt);
}
window.addEventListener('keydown', (e) => {
  if (mode !== 'desktop') return;
  if (keyboard.mesh.visible) { e.preventDefault(); keyboard.typeChar(e.key); return; }
  keys.add(e.code);
  if (e.code === 'Space') tryJump();
  if (e.code === 'KeyQ') tryTurn(Math.PI / 6);
  if (e.code === 'KeyE') tryTurn(-Math.PI / 6);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
let dragging = false;
renderer.domElement.addEventListener('pointerdown', () => { dragging = true; });
window.addEventListener('pointerup', () => { dragging = false; });
window.addEventListener('pointermove', (e) => {
  if (mode !== 'desktop' || !dragging) return;
  if (rules.canTurn || !meAlive()) rig.rotateY(-e.movementX * 0.004);
  else if (Math.abs(e.movementX) > 2) flash('The law forbids turning.');
  pitchDesk = Math.max(-1.3, Math.min(1.3, pitchDesk - e.movementY * 0.004));
});

// ---------- send my position (adaptive rate to stay inside free limits) ----------
let lastPosSend = 0;
let lastSent = '';
function sendPos() {
  if (!net || (state.phase === 'playing' && !meAlive())) return;
  const players = Math.max(1, net.players.size);
  const hz = Math.max(1, Math.min(5, 40 / players));
  const t = performance.now();
  if (t - lastPosSend < 1000 / hz) return;
  camera.getWorldPosition(headW);
  const h = [];
  const L = byHand('left'), R = byHand('right');
  for (const rec of [L, R]) {
    const src = rec ? (rec.isHand ? rec.hand.joints?.wrist : rec.grip) : null;
    if (src && (!rec.isHand || src.visible)) { src.getWorldPosition(tmpV); h.push(+tmpV.x.toFixed(2), +tmpV.y.toFixed(2), +tmpV.z.toFixed(2)); } else h.push(null, null, null);
  }
  const msg = { t: 'pos', id: net.myId, p: [+headW.x.toFixed(2), +headW.y.toFixed(2), +headW.z.toFixed(2)], ry: +headYaw().toFixed(2), h };
  const key = JSON.stringify(msg);
  if (key === lastSent && t - lastPosSend < 3000) return; // standing still: send rarely
  lastSent = key;
  lastPosSend = t;
  net.send(msg);
}

function updateAvatars(dt) {
  for (const [id, a] of remotes) {
    const k = 1 - Math.exp(-dt * 8);
    a.head.position.lerp(a.target, k);
    a.head.rotation.y = a.ry;
    const s = rules.playerScale;
    a.body.position.set(a.head.position.x, a.head.position.y - 0.62 * s, a.head.position.z);
    a.body.scale.setScalar(s);
    a.head.scale.setScalar(s);
    a.label.position.set(a.head.position.x, a.head.position.y + 0.35 * s, a.head.position.z);
    a.label.quaternion.copy(camera.getWorldQuaternion(new THREE.Quaternion()));
    const hs = a.hands;
    a.lh.visible = !!(hs && hs[0] != null);
    a.rh.visible = !!(hs && hs[3] != null);
    if (a.lh.visible) a.lh.position.lerp(tmpV.set(hs[0], hs[1], hs[2]), k);
    if (a.rh.visible) a.rh.position.lerp(tmpV.set(hs[3], hs[4], hs[5]), k);
    if (net?.online && performance.now() - a.seen > 15000) removeAvatar(id);
    if (state.phase === 'playing' && !state.alive.includes(id)) removeAvatar(id);
  }
}

// ---------- offline bots ----------
const BOT_LAWS = ['Nobody can jump', 'Gravity is ten times weaker', 'Everyone walks in slow motion', 'Nobody may enter the center', 'Everyone is tiny', 'The sun dies', 'Nobody can get closer than 3 meters to anyone', 'Turning is forbidden', 'The world gets smaller', 'Nobody can touch the ground'];
function botTick(dt) {
  if (!net || net.online || !net.isLeader()) return;
  const t = Date.now();
  for (const [id, b] of bots) {
    const alive = state.phase === 'playing' && state.alive.includes(id);
    if (!alive && state.phase === 'playing') continue;
    b.dir += (Math.random() - 0.5) * dt * 1.5;
    const sp = BASE.speed * 0.5 * rules.speedScale * dt;
    const [nx, nz] = clampToAllowed(b.x + Math.cos(b.dir) * sp, b.z + Math.sin(b.dir) * sp, rules, [{ x: rig.position.x, z: rig.position.z }]);
    if (Math.hypot(nx - b.x - Math.cos(b.dir) * sp, nz - b.z - Math.sin(b.dir) * sp) > 1e-3) b.dir += Math.PI * 0.6;
    b.x = nx; b.z = nz;
    handleMessage({ t: 'pos', id, p: [b.x, 1.6 * rules.playerScale + rules.minHeight, b.z], ry: -b.dir - Math.PI / 2, h: null });
    if (alive && t > b.quitAt && state.laws.length) { b.quitAt = Infinity; net.sendFromBot({ t: 'giveup', id }); }
    if (alive && state.lawmaker === id && !b.writing) {
      b.writing = true;
      setTimeout(() => {
        b.writing = false;
        const text = BOT_LAWS[Math.floor(Math.random() * BOT_LAWS.length)];
        const res = localJudge(text, state.laws);
        net.sendFromBot(res.ok ? { t: 'law', by: id, law: res.law } : { t: 'lawfail', by: id, reason: res.reason });
      }, 3000 + Math.random() * 4000);
    }
  }
}

// ---------- HUD follows the head lazily ----------
const hudPos = new THREE.Vector3(), hudQ = new THREE.Quaternion();
function updateHud(dt) {
  hudTarget.getWorldPosition(hudPos);
  hudTarget.getWorldQuaternion(hudQ);
  const k = 1 - Math.exp(-dt * 3);
  hud.mesh.position.lerp(hudPos, k);
  hud.mesh.quaternion.slerp(hudQ, k);
  hud.mesh.scale.setScalar(rules.playerScale);
  hud.mesh.visible = !keyboard.mesh.visible; // never cover the keyboard
}

// ---------- main loop ----------
const clock = new THREE.Clock();
let leaderAcc = 0, hudAcc = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(0.05, clock.getDelta());
  if (net) {
    leaderAcc += dt;
    if (leaderAcc > 0.25) { leaderAcc = 0; leaderTick(); }
    if (renderer.xr.isPresenting) xrInput(dt); else desktopInput(dt);
    enforceHead();
    physics(dt);
    updateLawmaker();
    botTick(dt);
    sendPos();
    updateAvatars(dt);
  }
  updateHud(dt);
  hudAcc += dt;
  if (hudAcc > 0.2) { hudAcc = 0; drawHud(); }
  renderer.render(scene, camera);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- start ----------
const menu = document.getElementById('menu');
const nameInput = document.getElementById('name');
const statusEl = document.getElementById('status');
nameInput.value = localStorage.getItem('lotu-name') || randomName();

let starting = false;
async function start(asDesktop) {
  const name = (nameInput.value || randomName()).trim().slice(0, 18);
  try { localStorage.setItem('lotu-name', name); } catch { /* storage may be blocked */ }
  if (net || starting) return;
  starting = true;
  try {
    const r = await fetch('/api/config', { cache: 'no-store' });
    if (r.ok) {
      const c = await r.json();
      if (c.SUPABASE_URL && c.SUPABASE_ANON_KEY) Object.assign(CONFIG, c);
    }
  } catch { /* no server: offline test */ }
  const online = CONFIG.SUPABASE_URL && CONFIG.SUPABASE_ANON_KEY && !CONFIG.SUPABASE_URL.includes('YOUR');
  net = online ? new OnlineNet(name, CONFIG) : new LocalNet(name, 4);
  net.onMessage(handleMessage);
  net.onPlayers(() => { for (const id of [...remotes.keys()]) if (!net.players.has(id)) removeAvatar(id); });
  statusEl.textContent = online ? 'Connecting to the universe…' : 'Offline test mode with bots (add Supabase keys in config.js to play online).';
  try { await net.connect(); } catch (e) { statusEl.textContent = e.message; net = null; starting = false; return; }
  starting = false;
  if (net.online && net.players.size > MAX_PLAYERS) {
    statusEl.textContent = `The universe is full (${MAX_PLAYERS} players). Try again in a few minutes.`;
    net.ch?.unsubscribe();
    net = null;
    starting = false;
    renderer.xr.getSession()?.end();
    return;
  }
  rig.position.set((Math.random() - 0.5) * 10, 0, (Math.random() - 0.5) * 10);
  drawSky();
  if (asDesktop) { mode = 'desktop'; menu.style.display = 'none'; }
}

document.getElementById('desktop').addEventListener('click', () => start(true));
const vrBtn = VRButton.createButton(renderer, { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
vrBtn.id = 'vrbutton';
document.getElementById('vrslot').appendChild(vrBtn);
vrBtn.addEventListener('click', () => start(false), { capture: true });
renderer.xr.addEventListener('sessionstart', () => { mode = 'xr'; menu.style.display = 'none'; camera.rotation.set(0, 0, 0); if (!net) start(false); });
renderer.xr.addEventListener('sessionend', () => { mode = 'menu'; menu.style.display = ''; });

// Installed from the Meta Horizon Store (PWA): jump straight into VR.
if (new URLSearchParams(location.search).get('source') === 'pwa' && navigator.xr) {
  navigator.xr.isSessionSupported('immersive-vr').then(async (ok) => {
    if (!ok) return;
    try {
      const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
      await start(false);
      renderer.xr.setSession(session);
    } catch { /* falls back to the Enter VR button */ }
  });
}
drawSky();
drawHud();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

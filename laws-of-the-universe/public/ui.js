import * as THREE from 'three';

// A flat panel drawn with a 2D canvas. Works on every headset.
export class CanvasPanel {
  constructor(pxW, pxH, mW, mH, { transparent = true } = {}) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = pxW;
    this.canvas.height = pxH;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(mW, mH),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.mW = mW;
    this.mH = mH;
  }
  draw(fn) {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    fn(this.ctx, this.canvas.width, this.canvas.height);
    this.texture.needsUpdate = true;
  }
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function wrapText(ctx, text, maxW) {
  const words = String(text).split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

// 3D keyboard: press keys with a controller ray + trigger, or poke them with your index finger.
const ROWS = [
  '1234567890'.split(''),
  'QWERTYUIOP'.split(''),
  'ASDFGHJKL\''.split(''),
  'ZXCVBNM,.?'.split(''),
];
const MAX_LEN = 120;

export class Keyboard3D {
  constructor(onSubmit) {
    this.onSubmit = onSubmit;
    this.text = '';
    this.panel = new CanvasPanel(1024, 662, 0.62, 0.62 * 662 / 1024, { transparent: true });
    this.mesh = this.panel.mesh;
    this.mesh.name = 'keyboard';
    this.keys = [];
    this.hover = null;
    this.flashKey = null;
    this.layout();
    this.redraw();
  }
  layout() {
    const top = 150, kh = 92, gap = 8, left = 22;
    const kw = (1024 - left * 2 - gap * 9) / 10;
    ROWS.forEach((row, ri) => {
      row.forEach((ch, ci) => {
        this.keys.push({ k: ch, x: left + ci * (kw + gap), y: top + ri * (kh + gap), w: kw, h: kh });
      });
    });
    const y = top + 4 * (kh + gap);
    this.keys.push({ k: 'SPACE', label: 'space', x: left, y, w: kw * 6 + gap * 5, h: kh });
    this.keys.push({ k: 'BACK', label: '⌫', x: left + 6 * (kw + gap), y, w: kw * 1.5 + gap, h: kh });
    this.keys.push({ k: 'SEND', label: 'SEND LAW', x: left + 7.6 * (kw + gap), y, w: 1024 - left - (left + 7.6 * (kw + gap)), h: kh });
  }
  redraw(secondsLeft = null) {
    this.panel.draw((c, W, H) => {
      c.fillStyle = 'rgba(8,6,24,0.92)';
      roundRect(c, 0, 0, W, H, 28); c.fill();
      c.strokeStyle = '#8f7bff'; c.lineWidth = 4; c.stroke();
      c.fillStyle = '#c9c0ff'; c.font = '600 26px system-ui, sans-serif';
      c.fillText(`WRITE A LAW OF THE UNIVERSE${secondsLeft != null ? `  ·  ${secondsLeft}s` : ''}`, 26, 40);
      c.fillStyle = '#ffffff'; c.font = '34px system-ui, sans-serif';
      const lines = wrapText(c, (this.text || '') + '▌', W - 52).slice(-2);
      lines.forEach((ln, i) => c.fillText(ln, 26, 88 + i * 40));
      c.fillStyle = '#8a86a8'; c.font = '20px system-ui, sans-serif';
      c.fillText(`${this.text.length}/${MAX_LEN}`, W - 110, 40);
      for (const key of this.keys) {
        const active = this.flashKey === key.k;
        const hov = this.hover === key.k;
        c.fillStyle = key.k === 'SEND' ? (active ? '#ffffff' : '#ff3b5c') : active ? '#ffffff' : hov ? '#3c3470' : '#211c44';
        roundRect(c, key.x, key.y, key.w, key.h, 14); c.fill();
        c.fillStyle = active ? '#000' : '#fff';
        c.font = key.label && key.label.length > 2 ? '600 30px system-ui, sans-serif' : '600 40px system-ui, sans-serif';
        const label = key.label || key.k;
        const tw = c.measureText(label).width;
        c.fillText(label, key.x + (key.w - tw) / 2, key.y + key.h / 2 + 14);
      }
    });
  }
  keyAtUV(uv) {
    const W = this.panel.canvas.width, H = this.panel.canvas.height;
    const px = uv.x * W, py = (1 - uv.y) * H;
    return this.keys.find((k) => px >= k.x && px <= k.x + k.w && py >= k.y && py <= k.y + k.h) || null;
  }
  press(k) {
    if (!k) return;
    if (k === 'BACK') this.text = this.text.slice(0, -1);
    else if (k === 'SPACE') { if (this.text.length < MAX_LEN) this.text += ' '; }
    else if (k === 'SEND') { const t = this.text.trim(); if (t.length >= 3) this.onSubmit(t); }
    else if (this.text.length < MAX_LEN) this.text += k.length === 1 ? (this.text.length === 0 ? k : k.toLowerCase()) : '';
    this.flashKey = k;
    setTimeout(() => { if (this.flashKey === k) { this.flashKey = null; this.redraw(); } }, 120);
    this.redraw();
  }
  typeChar(ch) {
    if (ch === 'Backspace') return this.press('BACK');
    if (ch === 'Enter') return this.press('SEND');
    if (ch.length === 1 && this.text.length < MAX_LEN) { this.text += ch; this.redraw(); }
  }
  reset() { this.text = ''; this.hover = null; this.redraw(); }
}

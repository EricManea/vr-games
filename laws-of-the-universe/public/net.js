// Networking. OnlineNet = Supabase Realtime (free plan). LocalNet = offline test with bots.
// Both expose: myId, myName, players (Map id -> {id, name, bot}), send(msg), onMessage(fn), onPlayers(fn), isLeader().

export function makeId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

const NAMES = ['Nova', 'Quasar', 'Comet', 'Orbit', 'Pulsar', 'Nebula', 'Vega', 'Rigel', 'Lyra', 'Atlas', 'Zenith', 'Photon'];
export function randomName() {
  return `${NAMES[Math.floor(Math.random() * NAMES.length)]} ${Math.floor(10 + Math.random() * 90)}`;
}

class BaseNet {
  constructor(name) {
    this.myId = makeId();
    this.myName = name || randomName();
    this.players = new Map();
    this.players.set(this.myId, { id: this.myId, name: this.myName, bot: false });
    this._msg = [];
    this._pl = [];
    this.online = false;
  }
  onMessage(fn) { this._msg.push(fn); }
  onPlayers(fn) { this._pl.push(fn); }
  _emit(msg) { for (const f of this._msg) f(msg); }
  _emitPlayers() { for (const f of this._pl) f(this.players); }
  // Leader = smallest id among real (non-bot) players. The leader runs the round.
  leaderId() {
    const ids = [...this.players.values()].filter((p) => !p.bot).map((p) => p.id).sort();
    return ids[0];
  }
  isLeader() { return this.leaderId() === this.myId; }
}

export class LocalNet extends BaseNet {
  constructor(name, botCount = 4) {
    super(name);
    for (let i = 1; i <= botCount; i++) {
      const id = `bot-${i}`;
      this.players.set(id, { id, name: `${randomName()} (bot)`, bot: true });
    }
  }
  async connect() { setTimeout(() => this._emitPlayers(), 0); }
  send(msg) { setTimeout(() => this._emit(msg), 0); } // loop back to ourselves
  sendFromBot(msg) { setTimeout(() => this._emit(msg), 0); }
}

export class OnlineNet extends BaseNet {
  constructor(name, config) {
    super(name);
    this.config = config;
    this.online = true;
  }
  async connect() {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    const client = createClient(this.config.SUPABASE_URL, this.config.SUPABASE_ANON_KEY, {
      realtime: { params: { eventsPerSecond: 20 } },
    });
    const ch = client.channel(this.config.ROOM || 'laws-of-the-universe-room-1', {
      config: { broadcast: { self: false }, presence: { key: this.myId } },
    });
    this.ch = ch;
    ch.on('broadcast', { event: 'msg' }, ({ payload }) => this._emit(payload));
    ch.on('presence', { event: 'sync' }, () => {
      const st = ch.presenceState();
      const next = new Map();
      for (const [id, metas] of Object.entries(st)) {
        next.set(id, { id, name: metas?.[0]?.name || 'Player', bot: false });
      }
      next.set(this.myId, { id: this.myId, name: this.myName, bot: false });
      this.players = next;
      this._emitPlayers();
    });
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Could not connect to the universe (timeout).')), 12000);
      ch.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          clearTimeout(t);
          await ch.track({ name: this.myName });
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          clearTimeout(t);
          reject(new Error(`Connection error: ${status}`));
        }
      });
    });
  }
  send(msg) {
    // Leader also needs its own messages (broadcast self:false), so loop back locally.
    this.ch?.send({ type: 'broadcast', event: 'msg', payload: msg });
    if (msg.t !== 'pos') setTimeout(() => this._emit(msg), 0);
  }
}

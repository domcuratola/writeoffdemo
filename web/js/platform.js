'use strict';
// Platform layer: assets, audio, input and the screen. Everything the game
// logic needs from the browser lives here.

const DATA = window.RMXP_DATA;
const SCREEN_W = 640;
const SCREEN_H = 480;
const FRAME_RATE = 40;               // RPG Maker XP runs its logic at 40 fps
const FONT_FAMILY = 'Arial, "Liberation Sans", Helvetica, sans-serif';

const warned = new Set();
function warnOnce(msg) {
  if (warned.has(msg)) return;
  warned.add(msg);
  console.warn('[player] ' + msg);
}
function idiv(a, b) { return Math.floor(a / b); }   // Ruby integer division
function rand(n) { return Math.floor(Math.random() * n); }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

// ---------------------------------------------------------------------------
// Assets: names in the game data are looked up case-insensitively, the way
// Windows does it, through the manifest the converter wrote.
// ---------------------------------------------------------------------------
const Assets = {
  images: new Map(),

  url(kind, name) {
    if (!name) return null;
    return DATA.assets[kind + '/' + String(name).toLowerCase()] || null;
  },

  image(kind, name) {
    if (!name) return null;
    const url = this.url(kind, name);
    if (!url) { warnOnce('missing image ' + kind + '/' + name); return null; }
    return this.images.get(url) || null;
  },

  preload(onProgress) {
    const urls = Object.keys(DATA.assets)
      .filter(k => /^(characters|pictures|titles|tilesets)\//.test(k))
      .map(k => DATA.assets[k]);
    let done = 0;
    const one = url => new Promise(resolve => {
      const img = new Image();
      const finish = ok => {
        if (ok) this.images.set(url, img); else warnOnce('could not load ' + url);
        done++;
        onProgress(done / urls.length);
        resolve();
      };
      img.onload = () => finish(true);
      img.onerror = () => finish(false);
      img.src = url;
    });
    return Promise.all(urls.map(one));
  },
};

// ---------------------------------------------------------------------------
// Audio. Music and ambience stream through <audio> elements; sound effects
// that are missing from the project (RTP files) fall back to synthesized ones.
// ---------------------------------------------------------------------------
const Sound = {
  loops: { bgm: null, bgs: null },
  me: null,
  ses: new Set(),
  ctx: null,
  paused: false,

  unlock() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC && !this.ctx) this.ctx = new AC();
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    } catch (e) { /* no Web Audio: synthesized effects stay silent */ }
  },

  _element(url, file, loop) {
    const el = new Audio(url);
    el.loop = loop;
    el.preload = 'auto';
    this._apply(el, file);
    return el;
  },

  _apply(el, file) {
    el.volume = clamp((file.volume == null ? 100 : file.volume) / 100, 0, 1);
    const rate = clamp((file.pitch || 100) / 100, 0.25, 4);
    if (el.playbackRate !== rate) {
      el.preservesPitch = false;
      el.mozPreservesPitch = false;
      el.webkitPreservesPitch = false;
      el.playbackRate = rate;
    }
  },

  _start(el) {
    if (this.paused) return;
    const p = el.play();
    if (p && p.catch) p.catch(() => {});
  },

  playLoop(slot, file) {
    const kind = slot;                                   // 'bgm' or 'bgs'
    if (!file || !file.name) { this.stopLoop(slot); return; }
    const url = Assets.url(kind, file.name);
    if (!url) { warnOnce('missing audio ' + kind + '/' + file.name); this.stopLoop(slot); return; }
    const cur = this.loops[slot];
    if (cur && cur.url === url && !cur.fade) {           // same track: keep playing
      this._apply(cur.el, file);
      if (cur.el.paused) this._start(cur.el);
      return;
    }
    this.stopLoop(slot);
    const el = this._element(url, file, true);
    this.loops[slot] = { el, url, fade: null };
    if (!(slot === 'bgm' && this.me)) this._start(el);
  },

  stopLoop(slot) {
    const cur = this.loops[slot];
    if (cur) { cur.el.pause(); cur.el.removeAttribute('src'); }
    this.loops[slot] = null;
  },

  fadeLoop(slot, seconds) {
    const cur = this.loops[slot];
    if (!cur) return;
    if (seconds <= 0) { this.stopLoop(slot); return; }
    cur.fade = { t0: performance.now(), ms: seconds * 1000, from: cur.el.volume };
  },

  playMe(file) {
    this.stopMe();
    if (!file || !file.name) return;
    const url = Assets.url('me', file.name);
    if (!url) { warnOnce('missing audio me/' + file.name); return; }
    const el = this._element(url, file, false);
    this.me = el;
    const bgm = this.loops.bgm;
    if (bgm) bgm.el.pause();
    el.onended = () => { if (this.me === el) this.stopMe(); };
    this._start(el);
  },

  stopMe() {
    if (!this.me) return;
    this.me.pause();
    this.me = null;
    const bgm = this.loops.bgm;
    if (bgm && !this.paused) this._start(bgm.el);
  },

  // role: one of the system sounds (cursor/decision/cancel/buzzer/save/load)
  se(file, role) {
    if (!file || !file.name) return;
    const url = Assets.url('se', file.name);
    if (url) {
      const el = this._element(url, file, false);
      this.ses.add(el);
      el.onended = el.onerror = () => this.ses.delete(el);
      this._start(el);
      return;
    }
    const guess = role || (/knock/i.test(file.name) ? 'knock' : null);
    if (guess) Synth.play(guess, (file.volume == null ? 100 : file.volume) / 100);
    else warnOnce('missing audio se/' + file.name);
  },

  stopSe() {
    for (const el of this.ses) el.pause();
    this.ses.clear();
  },

  stopAll() {
    this.stopLoop('bgm');
    this.stopLoop('bgs');
    this.stopMe();
    this.stopSe();
  },

  update(now) {
    for (const slot of ['bgm', 'bgs']) {
      const cur = this.loops[slot];
      if (!cur || !cur.fade) continue;
      const t = (now - cur.fade.t0) / cur.fade.ms;
      if (t >= 1) this.stopLoop(slot);
      else cur.el.volume = clamp(cur.fade.from * (1 - t), 0, 1);
    }
  },

  // tab hidden / shown
  setPaused(paused) {
    this.paused = paused;
    const bgmEl = this.loops.bgm && this.loops.bgm.el;
    const bgsEl = this.loops.bgs && this.loops.bgs.el;
    for (const el of [bgmEl, bgsEl, this.me]) {
      if (!el) continue;
      if (paused) el.pause();
      else if (!(el === bgmEl && this.me)) this._start(el);
    }
  },
};

const Synth = {
  _tone(freq, at, dur, type, gain, slideTo) {
    const ctx = Sound.ctx;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, at + dur);
    amp.gain.setValueAtTime(gain, at);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(amp).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + dur + 0.02);
  },

  play(kind, volume) {
    const ctx = Sound.ctx;
    if (!ctx || Sound.paused) return;
    const t = ctx.currentTime + 0.005;
    const v = clamp(volume == null ? 0.8 : volume, 0, 1);
    switch (kind) {
      case 'cursor': this._tone(1250, t, 0.04, 'square', 0.035 * v); break;
      case 'decision':
        this._tone(880, t, 0.07, 'square', 0.04 * v);
        this._tone(1320, t + 0.06, 0.1, 'square', 0.04 * v);
        break;
      case 'cancel': this._tone(660, t, 0.12, 'square', 0.04 * v, 330); break;
      case 'buzzer': this._tone(130, t, 0.2, 'sawtooth', 0.07 * v); break;
      case 'save':
      case 'load':
        this._tone(660, t, 0.08, 'triangle', 0.09 * v);
        this._tone(880, t + 0.08, 0.08, 'triangle', 0.09 * v);
        this._tone(1320, t + 0.16, 0.16, 'triangle', 0.09 * v);
        break;
      case 'knock':
        for (const at of [t, t + 0.17]) {
          this._tone(190, at, 0.09, 'sine', 0.7 * v, 70);
          this._tone(420, at, 0.03, 'triangle', 0.25 * v, 160);
        }
        break;
    }
  },
};

// ---------------------------------------------------------------------------
// Input, using RPG Maker XP's button numbers.
// ---------------------------------------------------------------------------
const Input = {
  DOWN: 2, LEFT: 4, RIGHT: 6, UP: 8, A: 11, B: 12, C: 13,
  held: {}, latch: {}, count: {}, dirOrder: [],
  tap: null,            // {x, y} in game pixels for one frame after a click/tap
  _pendingTap: null,

  KEYS: {
    ArrowDown: 2, ArrowLeft: 4, ArrowRight: 6, ArrowUp: 8,
    KeyS: 2, KeyA: 4, KeyD: 6, KeyW: 8,
    Enter: 13, Space: 13, KeyZ: 13, KeyC: 13,
    Escape: 12, KeyX: 12, Numpad0: 12, Insert: 12,
    ShiftLeft: 11, ShiftRight: 11,
  },

  press_(btn) {
    if (this.held[btn]) return;
    this.held[btn] = true;
    this.latch[btn] = true;
    if (btn <= 8) {
      this.dirOrder = this.dirOrder.filter(d => d !== btn);
      this.dirOrder.push(btn);
    }
  },

  release_(btn) {
    this.held[btn] = false;
    this.dirOrder = this.dirOrder.filter(d => d !== btn);
  },

  releaseAll() {
    this.held = {};
    this.dirOrder = [];
  },

  // once per logic frame
  update() {
    for (const btn of [2, 4, 6, 8, 11, 12, 13]) {
      if (this.held[btn] || this.latch[btn]) this.count[btn] = (this.count[btn] || 0) + 1;
      else this.count[btn] = 0;
      this.latch[btn] = false;
    }
    this.tap = this._pendingTap;
    this._pendingTap = null;
  },

  press(btn) { return (this.count[btn] || 0) > 0; },
  trigger(btn) { return this.count[btn] === 1; },
  repeat(btn) {
    const n = this.count[btn] || 0;
    return n === 1 || (n >= 16 && (n - 16) % 4 === 0);
  },

  dir4() {
    for (let i = this.dirOrder.length - 1; i >= 0; i--) {
      if (this.held[this.dirOrder[i]]) return this.dirOrder[i];
    }
    // a direction tapped and released between two frames still counts once
    for (const d of [2, 4, 6, 8]) if (this.count[d] === 1) return d;
    return 0;
  },

  enabled: false,       // off until Play is pressed, so Enter can press the button

  init(canvas) {
    window.addEventListener('keydown', e => {
      const btn = this.KEYS[e.code];
      if (!this.enabled || !btn || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      if (!e.repeat) this.press_(btn);
    });
    window.addEventListener('keyup', e => {
      const btn = this.KEYS[e.code];
      if (btn) this.release_(btn);
    });
    window.addEventListener('blur', () => this.releaseAll());
    canvas.addEventListener('pointerdown', e => {
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      this._pendingTap = {
        x: (e.clientX - r.left) * SCREEN_W / r.width,
        y: (e.clientY - r.top) * SCREEN_H / r.height,
      };
      e.preventDefault();
    });
  },
};

// ---------------------------------------------------------------------------
// Screen. The map, characters and pictures are composed at 640x480 on an
// offscreen canvas, then scaled up; windows and text are drawn on top at the
// display's full resolution so they stay sharp.
// ---------------------------------------------------------------------------
const Gfx = {
  canvas: null, ctx: null,
  scene: null, sctx: null,
  snap: null,
  k: 1,
  frozen: false, transTotal: 0, transLeft: 0,

  init(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.scene = document.createElement('canvas');
    this.scene.width = SCREEN_W;
    this.scene.height = SCREEN_H;
    this.sctx = this.scene.getContext('2d');
    this.sctx.imageSmoothingEnabled = false;
    this.snap = document.createElement('canvas');
    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => this.resize());
    if (window.ResizeObserver) new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
  },

  resize() {
    const stage = this.canvas.parentElement;
    if (!stage.clientWidth || !stage.clientHeight) return;   // not laid out yet
    const dpr = window.devicePixelRatio || 1;
    const fit = Math.min(stage.clientWidth / SCREEN_W, stage.clientHeight / SCREEN_H);
    let k = fit * dpr;                       // device pixels per game pixel
    const whole = Math.floor(k);
    // Whole multiples keep pixel art crisp, so prefer one when it costs little
    // size. Small screens (phones) use every pixel they have instead.
    if (fit >= 1 && whole / k >= 0.82) k = whole;
    const w = Math.max(1, Math.round(SCREEN_W * k));
    const h = Math.max(1, Math.round(SCREEN_H * k));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.canvas.style.width = (w / dpr) + 'px';
    this.canvas.style.height = (h / dpr) + 'px';
    this.k = w / SCREEN_W;
  },

  // Graphics.freeze: keep showing the current picture until transition()
  freeze() {
    this.snap.width = this.canvas.width;
    this.snap.height = this.canvas.height;
    const sc = this.snap.getContext('2d');
    sc.fillStyle = '#000';
    sc.fillRect(0, 0, this.snap.width, this.snap.height);
    sc.drawImage(this.canvas, 0, 0);
    this.frozen = true;
    this.transTotal = 0;
    this.transLeft = 0;
  },

  // Graphics.transition: cross-fade from the frozen picture over n frames
  transition(frames) {
    if (!this.frozen) return;
    if (frames <= 0) { this.frozen = false; return; }
    this.transTotal = frames;
    this.transLeft = frames;
  },

  // once per logic frame; true while a transition is holding the game
  tick() {
    if (!this.frozen || this.transTotal <= 0) return false;
    this.transLeft--;
    if (this.transLeft <= 0) { this.frozen = false; this.transTotal = 0; }
    return true;
  },

  present(drawUI) {
    const c = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.imageSmoothingEnabled = !Number.isInteger(this.k);
    c.imageSmoothingQuality = 'high';
    c.drawImage(this.scene, 0, 0, cw, ch);
    c.setTransform(this.k, 0, 0, this.k, 0, 0);
    drawUI(c);
    if (this.frozen) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = this.transTotal > 0 ? this.transLeft / this.transTotal : 1;
      c.drawImage(this.snap, 0, 0, cw, ch);
      c.globalAlpha = 1;
    }
  },
};

// Screen colour tone (red, green, blue, gray), each -255..255, added to every
// pixel the way RPG Maker does it.
function applyTone(c, tone) {
  const r = Math.round(tone[0]), g = Math.round(tone[1]), b = Math.round(tone[2]);
  const gray = Math.round(tone[3]);
  if (!r && !g && !b && !gray) return;
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  if (gray > 0) {
    c.globalCompositeOperation = 'saturation';
    c.fillStyle = 'rgba(128,128,128,' + clamp(gray / 255, 0, 1) + ')';
    c.fillRect(0, 0, SCREEN_W, SCREEN_H);
  }
  if (r > 0 || g > 0 || b > 0) {
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = 'rgb(' + Math.max(r, 0) + ',' + Math.max(g, 0) + ',' + Math.max(b, 0) + ')';
    c.fillRect(0, 0, SCREEN_W, SCREEN_H);
  }
  if (r < 0 || g < 0 || b < 0) {
    if (r <= -255 && g <= -255 && b <= -255) {
      c.globalCompositeOperation = 'source-over';
      c.fillStyle = '#000';
      c.fillRect(0, 0, SCREEN_W, SCREEN_H);
    } else {
      // subtract = invert, add, invert back
      c.globalCompositeOperation = 'difference';
      c.fillStyle = '#fff';
      c.fillRect(0, 0, SCREEN_W, SCREEN_H);
      c.globalCompositeOperation = 'lighter';
      c.fillStyle = 'rgb(' + Math.max(-r, 0) + ',' + Math.max(-g, 0) + ',' + Math.max(-b, 0) + ')';
      c.fillRect(0, 0, SCREEN_W, SCREEN_H);
      c.globalCompositeOperation = 'difference';
      c.fillStyle = '#fff';
      c.fillRect(0, 0, SCREEN_W, SCREEN_H);
    }
  }
  c.restore();
}

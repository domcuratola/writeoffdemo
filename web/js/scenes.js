'use strict';
// Scenes (splash, title, map), the windows drawn on top of them, map
// rendering and saving.

// XP's default font is Arial "size 22", a 22px line box: about a 19px em.
const UI_FONT = '19px ' + FONT_FAMILY;
const TEXT_COLORS = ['#ffffff', '#8080ff', '#ff8080', '#80ff80', '#80ffff', '#ff80ff', '#ffff80', '#c0c0c0'];
const measureCtx = document.createElement('canvas').getContext('2d');

function textWidth(text) {
  measureCtx.font = UI_FONT;
  return measureCtx.measureText(text).width;
}

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

// The original window skin comes from RPG Maker's RTP, which is not part of
// the project, so the frame is drawn here in the same blue style.
function drawWindowFrame(c, x, y, w, h, opacity, backOpacity) {
  if (opacity <= 0) return;
  c.save();
  c.globalAlpha *= (opacity / 255) * (backOpacity / 255);
  const fill = c.createLinearGradient(0, y, 0, y + h);
  fill.addColorStop(0, '#2848b0');
  fill.addColorStop(1, '#0e1a58');
  roundRect(c, x + 2, y + 2, w - 4, h - 4, 4);
  c.fillStyle = fill;
  c.fill();
  c.restore();
  c.save();
  c.globalAlpha *= opacity / 255;
  c.lineWidth = 2;
  c.strokeStyle = '#e6ebff';
  roundRect(c, x + 1, y + 1, w - 2, h - 2, 5);
  c.stroke();
  c.lineWidth = 1;
  c.strokeStyle = 'rgba(12,20,70,0.85)';
  roundRect(c, x + 3.5, y + 3.5, w - 7, h - 7, 3);
  c.stroke();
  c.restore();
}

function drawCursorRect(c, x, y, w, h, blink) {
  const pulse = 0.5 + 0.5 * Math.sin(blink / FRAME_RATE * Math.PI * 2);
  c.save();
  c.globalAlpha *= 0.28 + 0.22 * pulse;
  roundRect(c, x, y + 1, w, h - 2, 4);
  c.fillStyle = '#b8ccff';
  c.fill();
  c.globalAlpha = Math.min(1, c.globalAlpha * 2.2);
  c.lineWidth = 1;
  c.strokeStyle = '#ffffff';
  roundRect(c, x + 0.5, y + 1.5, w - 1, h - 3, 4);
  c.stroke();
  c.restore();
}

// ---------------------------------------------------------------------------
// A vertical list of commands (title screen, pause menu)
// ---------------------------------------------------------------------------
class CommandWindow {
  constructor(width, commands) {
    this.w = width;
    this.h = commands.length * 32 + 32;
    this.x = 0;
    this.y = 0;
    this.commands = commands;
    this.index = 0;
    this.disabled = new Set();
    this.back_opacity = 255;
    this.blink = 0;
  }

  update() {
    this.blink++;
    const n = this.commands.length;
    if (Input.repeat(Input.DOWN) && (Input.trigger(Input.DOWN) || this.index < n - 1)) {
      systemSe('cursor');
      this.index = (this.index + 1) % n;
    }
    if (Input.repeat(Input.UP) && (Input.trigger(Input.UP) || this.index >= 1)) {
      systemSe('cursor');
      this.index = (this.index - 1 + n) % n;
    }
  }

  rowAt(point) {
    if (!point) return -1;
    if (point.x < this.x || point.x >= this.x + this.w) return -1;
    const row = Math.floor((point.y - this.y - 16) / 32);
    return row >= 0 && row < this.commands.length ? row : -1;
  }

  draw(c) {
    drawWindowFrame(c, this.x, this.y, this.w, this.h, 255, this.back_opacity);
    const cx = this.x + 16, cy = this.y + 16;
    drawCursorRect(c, cx, cy + this.index * 32, this.w - 32, 32, this.blink);
    c.font = UI_FONT;
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    this.commands.forEach((label, i) => {
      c.fillStyle = this.disabled.has(i) ? 'rgba(255,255,255,0.5)' : '#ffffff';
      c.fillText(label, cx + 4, cy + i * 32 + 17);
    });
  }
}

// ---------------------------------------------------------------------------
// Message window (Show Text / Show Choices)
// ---------------------------------------------------------------------------
class MessageWindow {
  constructor() {
    this.x = 80;
    this.y = 304;
    this.w = 480;
    this.h = 160;
    this.visible = false;
    this.opacity = 255;
    this.back_opacity = 255;
    this.contents_opacity = 255;
    this.fade_in = false;
    this.fade_out = false;
    this.contents_showing = false;
    this.cursor_width = 0;
    this.choice_start = 99;
    this.active = false;
    this.index = -1;
    this.item_max = 0;
    this.pause = false;
    this.lines = [];
    this.blink = 0;
  }

  terminate_message() {
    const T = G.temp;
    this.active = false;
    this.pause = false;
    this.index = -1;
    this.lines = [];
    this.contents_showing = false;
    if (T.message_proc) T.message_proc();
    T.message_text = null;
    T.message_proc = null;
    T.choice_start = 99;
    T.choice_max = 0;
    T.choice_cancel_type = 0;
    T.choice_proc = null;
  }

  dispose() {
    this.terminate_message();
    G.temp.message_window_showing = false;
  }

  // Lay the text out: control codes \V[n] \N[n] \C[n] \\ are honoured, and a
  // line that is too wide for the window is squeezed rather than cut off.
  refresh() {
    const T = G.temp;
    this.lines = [];
    this.cursor_width = 0;
    this.choice_start = T.choice_start;
    let text = T.message_text || '';
    let before;
    do {
      before = text;
      text = text.replace(/\\[Vv]\[(\d+)\]/g, (m, n) => String(G.variables[Number(n)] || 0));
    } while (text !== before);
    text = text.replace(/\\[Nn]\[(\d+)\]/g, (m, n) => (DATA.actors[n] ? DATA.actors[n].name : ''));
    text = text.replace(/\\\\/g, '\u0000')
      .replace(/\\[Cc]\[(\d+)\]/g, '\u0001[$1]')
      .replace(/\\[Gg]/g, '');

    let color = 0;
    let row = 0;
    let line = { indent: this.choice_start === 0 ? 8 : 0, segs: [], width: 0, scale: 1 };
    let buffer = '';
    const flush = () => {
      if (buffer) line.segs.push({ text: buffer, color });
      buffer = '';
    };
    const endLine = () => {
      flush();
      const lastSeg = line.segs[line.segs.length - 1];
      if (lastSeg) lastSeg.text = lastSeg.text.replace(/\s+$/, '');
      let width = 0;
      for (const seg of line.segs) { seg.width = textWidth(seg.text); width += seg.width; }
      const room = this.w - 32 - 4 - line.indent;
      if (width > room) { line.scale = room / width; width = room; }
      line.width = width;
      if (row >= this.choice_start) this.cursor_width = Math.max(this.cursor_width, line.indent + width);
      this.lines.push(line);
      row++;
      line = { indent: row >= this.choice_start ? 8 : 0, segs: [], width: 0, scale: 1 };
    };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '\u0001') {
        const m = /^\[(\d+)\]/.exec(text.slice(i + 1));
        if (m) {
          flush();
          const n = Number(m[1]);
          if (n >= 0 && n <= 7) color = n;
          i += m[0].length;
        }
      } else if (ch === '\n') {
        endLine();
      } else {
        buffer += ch === '\u0000' ? '\\' : ch;
      }
    }
    flush();
    if (line.segs.length) endLine();

    if (T.choice_max > 0) {
      this.item_max = T.choice_max;
      this.active = true;
      this.index = 0;
    }
  }

  reset_window() {
    this.y = [16, 160, 304][G.system.message_position] || 304;
    this.opacity = G.system.message_frame === 0 ? 255 : 0;
    this.back_opacity = 160;
  }

  choiceAt(point) {
    if (!point || this.index < 0) return -1;
    if (point.x < this.x || point.x >= this.x + this.w) return -1;
    const row = Math.floor((point.y - this.y - 16) / 32) - this.choice_start;
    return row >= 0 && row < this.item_max ? row : -1;
  }

  update() {
    const T = G.temp;
    this.blink++;
    if (this.active && this.item_max > 0 && this.index >= 0) {
      const n = this.item_max;
      if (Input.repeat(Input.DOWN) && (Input.trigger(Input.DOWN) || this.index < n - 1)) {
        systemSe('cursor');
        this.index = (this.index + 1) % n;
      }
      if (Input.repeat(Input.UP) && (Input.trigger(Input.UP) || this.index >= 1)) {
        systemSe('cursor');
        this.index = (this.index - 1 + n) % n;
      }
    }
    if (this.fade_in) {
      this.contents_opacity = Math.min(255, this.contents_opacity + 24);
      if (this.contents_opacity === 255) this.fade_in = false;
      return;
    }
    if (this.contents_showing) {
      if (T.choice_max === 0) this.pause = true;
      let confirm = Input.trigger(Input.C);
      if (Input.tap) {                       // click / tap: a choice row, or "next"
        if (T.choice_max > 0) {
          const row = this.choiceAt(Input.tap);
          if (row >= 0) { this.index = row; confirm = true; }
        } else {
          confirm = true;
        }
      }
      if (Input.trigger(Input.B) && T.choice_max > 0 && T.choice_cancel_type > 0) {
        systemSe('cancel');
        T.choice_proc(T.choice_cancel_type - 1);
        this.terminate_message();
        return;
      }
      if (confirm) {
        if (T.choice_max > 0) {
          systemSe('decision');
          T.choice_proc(this.index);
        }
        this.terminate_message();
      }
      return;
    }
    if (!this.fade_out && T.message_text !== null) {
      this.contents_showing = true;
      T.message_window_showing = true;
      this.reset_window();
      this.refresh();
      this.visible = true;
      this.contents_opacity = 0;
      this.fade_in = true;
      return;
    }
    if (this.visible) {
      this.fade_out = true;
      this.opacity = Math.max(0, this.opacity - 48);
      if (this.opacity === 0) {
        this.visible = false;
        this.fade_out = false;
        T.message_window_showing = false;
      }
    }
  }

  draw(c) {
    if (!this.visible) return;
    drawWindowFrame(c, this.x, this.y, this.w, this.h, this.opacity, this.back_opacity);
    if (this.contents_opacity <= 0) return;
    const cx = this.x + 16, cy = this.y + 16;
    c.save();
    c.globalAlpha = this.contents_opacity / 255;
    if (this.index >= 0) {
      drawCursorRect(c, cx + 8, cy + (this.choice_start + this.index) * 32, this.cursor_width, 32, this.blink);
    }
    c.font = UI_FONT;
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    this.lines.forEach((line, i) => {
      let x = cx + 4 + line.indent;
      const y = cy + i * 32 + 17;
      for (const seg of line.segs) {
        c.fillStyle = TEXT_COLORS[seg.color];
        if (line.scale === 1) {
          c.fillText(seg.text, x, y);
        } else {
          c.save();
          c.translate(x, y);
          c.scale(line.scale, 1);
          c.fillText(seg.text, 0, 0);
          c.restore();
        }
        x += seg.width * line.scale;
      }
    });
    if (this.pause && Math.floor(this.blink / 16) % 2 === 0) {
      const px = this.x + this.w / 2, py = this.y + this.h - 15;
      c.beginPath();
      c.moveTo(px - 7, py);
      c.lineTo(px + 7, py);
      c.lineTo(px, py + 8);
      c.closePath();
      c.fillStyle = '#ffffff';
      c.fill();
    }
    c.restore();
  }
}

// ---------------------------------------------------------------------------
// Map rendering
// ---------------------------------------------------------------------------
// The tileset image can be tens of thousands of pixels tall. Tiles in use are
// copied once into small atlas pages so every frame draws from those.
const Tiles = {
  PAGE: 1024,
  pages: [],
  slots: new Map(),
  count: 0,

  get(tilesetName, id) {
    const key = tilesetName + ':' + id;
    if (this.slots.has(key)) return this.slots.get(key);
    let slot = null;
    const img = Assets.image('tilesets', tilesetName);
    if (img && id >= 384) {
      const n = id - 384;
      const sx = (n % 8) * 32;
      const sy = Math.floor(n / 8) * 32;
      if (sy + 32 <= img.height) {
        const perPage = (this.PAGE / 32) * (this.PAGE / 32);
        const page = Math.floor(this.count / perPage);
        if (!this.pages[page]) {
          const canvas = document.createElement('canvas');
          canvas.width = this.PAGE;
          canvas.height = this.PAGE;
          this.pages[page] = canvas;
        }
        const pos = this.count % perPage;
        const x = (pos % (this.PAGE / 32)) * 32;
        const y = Math.floor(pos / (this.PAGE / 32)) * 32;
        this.pages[page].getContext('2d').drawImage(img, sx, sy, 32, 32, x, y, 32, 32);
        slot = { canvas: this.pages[page], x, y };
        this.count++;
      }
    }
    this.slots.set(key, slot);
    return slot;
  },
};

const MapView = {
  draw(s) {
    const map = G.map;
    if (!map || !map.map) return;
    const screen = G.screen;
    const ox = idiv(map.display_x, 4);
    const oy = idiv(map.display_y, 4);
    const w = map.width, h = map.height;
    const data = map.map.data;
    const priorities = map.priorities;
    const sprites = [];

    s.save();
    const shake = Math.round(screen.shake);
    if (shake) s.translate(-shake, 0);

    // tiles: priority 0 is the floor; higher priorities are sorted in with
    // the characters so people can walk behind tall furniture
    const tx0 = Math.max(0, idiv(ox, 32)), ty0 = Math.max(0, idiv(oy, 32));
    const tx1 = Math.min(w - 1, tx0 + 20), ty1 = Math.min(h - 1, ty0 + 15);
    for (let z = 0; z < 3; z++) {
      for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          const id = data[tx + ty * w + z * w * h];
          if (id < 384) continue;
          const slot = Tiles.get(map.tileset_name, id);
          if (!slot) continue;
          const px = tx * 32 - ox, py = ty * 32 - oy;
          const p = priorities[id] || 0;
          if (p === 0) s.drawImage(slot.canvas, slot.x, slot.y, 32, 32, px, py, 32, 32);
          else sprites.push({ z: py + 32 + p * 32, slot, px, py, alpha: 1, blend: 0 });
        }
      }
    }

    const characters = map.eventList.concat([G.player]);
    for (const ch of characters) {
      if (ch.transparent || ch.opacity <= 0) continue;
      if (ch.tile_id >= 384) {
        const slot = Tiles.get(map.tileset_name, ch.tile_id);
        if (!slot) continue;
        sprites.push({
          z: ch.screen_z(32), slot, px: ch.screen_x() - 16, py: ch.screen_y() - 32,
          alpha: ch.opacity / 255, blend: ch.blend_type,
        });
      } else if (ch.character_name) {
        const img = Assets.image('characters', ch.character_name);
        if (!img) continue;
        const cw = img.width / 4, chh = img.height / 4;
        sprites.push({
          z: ch.screen_z(chh), img, sx: ch.pattern * cw, sy: (ch.direction - 2) / 2 * chh, cw, chh,
          px: ch.screen_x() - cw / 2, py: ch.screen_y() - chh,
          alpha: ch.opacity / 255, blend: ch.blend_type, hue: ch.character_hue,
        });
      }
    }

    sprites.sort((a, b) => a.z - b.z);
    for (const sp of sprites) {
      s.globalAlpha = sp.alpha;
      s.globalCompositeOperation = sp.blend === 1 ? 'lighter' : 'source-over';
      if (sp.slot) {
        s.drawImage(sp.slot.canvas, sp.slot.x, sp.slot.y, 32, 32, sp.px, sp.py, 32, 32);
      } else {
        if (sp.hue) s.filter = 'hue-rotate(' + sp.hue + 'deg)';
        s.drawImage(sp.img, sp.sx, sp.sy, sp.cw, sp.chh, Math.round(sp.px), sp.py, sp.cw, sp.chh);
        if (sp.hue) s.filter = 'none';
      }
    }
    s.restore();

    applyTone(s, screen.tone);

    // pictures sit above the map and are not affected by the screen tone
    for (let i = 1; i <= 50; i++) {
      const pic = screen.pictures[i];
      if (!pic.name || pic.opacity <= 0) continue;
      const img = Assets.image('pictures', pic.name);
      if (!img) continue;
      s.save();
      s.globalAlpha = clamp(pic.opacity / 255, 0, 1);
      if (pic.blend_type === 1) s.globalCompositeOperation = 'lighter';
      s.translate(pic.x, pic.y);
      if (pic.angle) s.rotate(-pic.angle * Math.PI / 180);
      s.scale(pic.zoom_x / 100, pic.zoom_y / 100);
      if (pic.origin === 0) s.drawImage(img, 0, 0);
      else s.drawImage(img, -img.width / 2, -img.height / 2);
      s.restore();
    }

    const flash = screen.flash_color;
    if (screen.flash_duration > 0 && flash[3] > 0) {
      s.save();
      s.globalAlpha = clamp(flash[3] / 255, 0, 1);
      s.fillStyle = 'rgb(' + flash[0] + ',' + flash[1] + ',' + flash[2] + ')';
      s.fillRect(0, 0, SCREEN_W, SCREEN_H);
      s.restore();
    }
  },
};

// ---------------------------------------------------------------------------
// Saving (one slot, kept in this browser's local storage)
// ---------------------------------------------------------------------------
const CHARACTER_FIELDS = [
  'x', 'y', 'direction', 'pattern', 'tile_id', 'character_name', 'character_hue', 'opacity',
  'blend_type', 'through', 'transparent', 'move_speed', 'move_frequency', 'walk_anime',
  'step_anime', 'direction_fix', 'always_on_top', 'original_direction', 'original_pattern',
];

const SaveData = {
  key: 'rmxp-web:' + DATA.title + ':save1',

  exists() {
    try { return !!window.localStorage.getItem(this.key); } catch (e) { return false; }
  },

  _character(ch) {
    const out = {};
    for (const f of CHARACTER_FIELDS) out[f] = ch[f];
    return out;
  },

  _restore(ch, saved) {
    for (const f of CHARACTER_FIELDS) if (saved[f] !== undefined) ch[f] = saved[f];
    ch.real_x = ch.x * 128;
    ch.real_y = ch.y * 128;
  },

  save() {
    const S = G.system;
    const events = {};
    for (const ev of G.map.eventList) {
      events[ev.id] = Object.assign(this._character(ev), { erased: ev.erased });
    }
    const pictures = [];
    for (let i = 1; i <= 50; i++) {
      const p = G.screen.pictures[i];
      if (p.name) pictures.push(Object.assign({}, p));
    }
    const data = {
      v: 1,
      switches: G.switches, variables: G.variables, selfSwitches: G.selfSwitches,
      system: {
        playing_bgm: S.playing_bgm, playing_bgs: S.playing_bgs,
        memorized_bgm: S.memorized_bgm, memorized_bgs: S.memorized_bgs,
        message_position: S.message_position, message_frame: S.message_frame,
        menu_disabled: S.menu_disabled, save_disabled: S.save_disabled,
        timer: S.timer, timer_working: S.timer_working,
      },
      screen: { tone: G.screen.tone, pictures },
      map_id: G.map.map_id, display_x: G.map.display_x, display_y: G.map.display_y,
      player: this._character(G.player),
      events,
    };
    try {
      window.localStorage.setItem(this.key, JSON.stringify(data));
      return true;
    } catch (e) {
      warnOnce('could not save: ' + e.message);
      return false;
    }
  },

  load() {
    let data;
    try { data = JSON.parse(window.localStorage.getItem(this.key)); } catch (e) { return false; }
    if (!data || data.v !== 1 || !DATA.maps[data.map_id]) return false;
    createGameObjects();
    G.switches = data.switches || [];
    G.variables = data.variables || [];
    G.selfSwitches = data.selfSwitches || {};
    Object.assign(G.system, data.system);
    G.screen.tone = data.screen.tone.slice();
    G.screen.tone_target = data.screen.tone.slice();
    for (const p of data.screen.pictures) Object.assign(G.screen.pictures[p.number], p);
    G.map.setup(data.map_id);
    this._restore(G.player, data.player);
    for (const ev of G.map.eventList) {
      const saved = data.events[ev.id];
      if (!saved) continue;
      if (saved.erased) ev.erase();
      this._restore(ev, saved);
    }
    G.map.display_x = data.display_x;
    G.map.display_y = data.display_y;
    G.system.bgm_play(G.system.playing_bgm);
    G.system.bgs_play(G.system.playing_bgs);
    return true;
  },
};

// ---------------------------------------------------------------------------
// Scenes
// ---------------------------------------------------------------------------
const SceneManager = {
  scene: null,
  pending: null,

  goto(scene) { this.pending = scene; },

  // one logic frame
  step() {
    if (Gfx.tick()) return;          // a fade is playing; the game waits, as in XP
    Input.update();
    if (this.scene) this.scene.update();
    if (this.pending) {
      Gfx.freeze();
      if (this.scene && this.scene.terminate) this.scene.terminate();
      this.scene = this.pending;
      this.pending = null;
      this.scene.start();
      Gfx.transition(this.scene.transitionFrames);
    }
  },

  render() {
    const s = Gfx.sctx;
    s.setTransform(1, 0, 0, 1, 0, 0);
    s.globalAlpha = 1;
    s.globalCompositeOperation = 'source-over';
    s.fillStyle = '#000';
    s.fillRect(0, 0, SCREEN_W, SCREEN_H);
    if (this.scene) this.scene.drawScene(s);
    Gfx.present(c => { if (this.scene) this.scene.drawUI(c); });
  },
};

class SceneSplash {
  constructor(config) {
    this.images = config.pictures.slice();
    this.displayFrames = Math.max(1, Math.round(FRAME_RATE * config.display));
    this.transitionFrames = Math.max(1, Math.round(FRAME_RATE * config.transition));
    this.current = null;
    this.timer = 0;
  }
  start() { this.next(); }
  next() {
    this.current = this.images.shift();
    this.timer = this.displayFrames;
  }
  update() {
    this.timer--;
    if (this.timer > 0 && !Input.trigger(Input.C) && !Input.tap) return;
    if (this.images.length) {
      Gfx.freeze();
      this.next();
      Gfx.transition(this.transitionFrames);
    } else {
      SceneManager.goto(new SceneTitle());
    }
  }
  drawScene(s) {
    const img = Assets.image('titles', this.current);
    if (img) s.drawImage(img, 0, 0);
  }
  drawUI() {}
}

class SceneTitle {
  constructor() { this.transitionFrames = 8; }

  start() {
    this.continue_enabled = SaveData.exists();
    this.window = new CommandWindow(192, ['New Game', 'Continue']);
    this.window.back_opacity = 160;
    this.window.x = 320 - this.window.w / 2;
    this.window.y = 188;
    if (this.continue_enabled) this.window.index = 1;
    else this.window.disabled.add(1);
    Sound.stopMe();
    Sound.stopLoop('bgs');
    Sound.playLoop('bgm', DATA.system.title_bgm);
  }

  update() {
    this.window.update();
    let confirm = Input.trigger(Input.C);
    const row = this.window.rowAt(Input.tap);
    if (row >= 0) { this.window.index = row; confirm = true; }
    if (!confirm) return;
    if (this.window.index === 0) this.command_new_game();
    else this.command_continue();
  }

  command_new_game() {
    systemSe('decision');
    Sound.stopLoop('bgm');
    createGameObjects();
    G.map.setup(DATA.system.start_map_id);
    G.player.moveto(DATA.system.start_x, DATA.system.start_y);
    G.player.refresh();
    G.map.autoplay();
    G.map.update();
    SceneManager.goto(new SceneMap());
  }

  command_continue() {
    if (!this.continue_enabled) { systemSe('buzzer'); return; }
    Sound.stopLoop('bgm');
    if (!SaveData.load()) {
      systemSe('buzzer');
      Sound.playLoop('bgm', DATA.system.title_bgm);
      return;
    }
    systemSe('load');
    G.player.refresh();
    G.map.update();
    SceneManager.goto(new SceneMap());
  }

  drawScene(s) {
    const img = Assets.image('titles', DATA.system.title_name);
    if (img) s.drawImage(img, 0, 0);
  }

  drawUI(c) { this.window.draw(c); }
}

class SceneMap {
  constructor() {
    this.transitionFrames = 8;
    this.message = null;
    this.menu = null;
  }

  start() { this.message = new MessageWindow(); }

  terminate() { this.message.dispose(); }

  update() {
    if (this.menu) { this.update_menu(); return; }
    const T = G.temp;
    for (;;) {
      G.map.update();
      G.system.map_interpreter.update();
      G.player.update();
      G.system.update();
      G.screen.update();
      if (!T.player_transferring) break;
      this.transfer_player();
      if (T.transition_processing) break;
    }
    this.message.update();
    if (T.to_title) {
      T.to_title = false;
      SceneManager.goto(new SceneTitle());
      return;
    }
    if (T.transition_processing) {
      T.transition_processing = false;
      Gfx.transition(T.transition_name === '' ? 20 : 40);
    }
    if (T.message_window_showing) return;
    if (Input.trigger(Input.B) && !G.system.map_interpreter.running() && !G.system.menu_disabled) {
      T.menu_calling = true;
    }
    if (T.menu_calling && !G.player.moving()) {
      T.menu_calling = false;
      systemSe('decision');
      G.player.straighten();
      this.open_menu();
    }
  }

  transfer_player() {
    const T = G.temp;
    T.player_transferring = false;
    if (G.map.map_id !== T.player_new_map_id) G.map.setup(T.player_new_map_id);
    G.player.moveto(T.player_new_x, T.player_new_y);
    switch (T.player_new_direction) {
      case 2: G.player.turn_down(); break;
      case 4: G.player.turn_left(); break;
      case 6: G.player.turn_right(); break;
      case 8: G.player.turn_up(); break;
    }
    G.player.straighten();
    G.map.update();
    if (T.transition_processing) {
      T.transition_processing = false;
      Gfx.transition(20);
    }
    G.map.autoplay();
  }

  // A small pause menu stands in for XP's item/equipment menu, which this
  // game does not use.
  open_menu() {
    this.menu = new CommandWindow(192, ['Save', 'To Title', 'Cancel']);
    this.menu.x = 320 - this.menu.w / 2;
    this.menu.y = 240 - this.menu.h / 2;
    if (G.system.save_disabled) this.menu.disabled.add(0);
  }

  update_menu() {
    const menu = this.menu;
    menu.update();
    if (Input.trigger(Input.B)) {
      systemSe('cancel');
      this.menu = null;
      return;
    }
    let confirm = Input.trigger(Input.C);
    const row = menu.rowAt(Input.tap);
    if (row >= 0) { menu.index = row; confirm = true; }
    if (!confirm) return;
    if (menu.index === 0) {
      if (menu.disabled.has(0) || !SaveData.save()) { systemSe('buzzer'); return; }
      systemSe('save');
      this.menu = null;
    } else if (menu.index === 1) {
      systemSe('decision');
      this.menu = null;
      Sound.fadeLoop('bgs', 0.8);
      SceneManager.goto(new SceneTitle());
    } else {
      systemSe('cancel');
      this.menu = null;
    }
  }

  drawScene(s) { MapView.draw(s); }

  drawUI(c) {
    if (G.system.timer_working) {
      const total = idiv(G.system.timer, FRAME_RATE);
      const label = String(idiv(total, 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
      c.save();
      c.font = '28px ' + FONT_FAMILY;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#ffffff';
      c.fillText(label, SCREEN_W - 44, 24);
      c.restore();
    }
    this.message.draw(c);
    if (this.menu) this.menu.draw(c);
  }
}

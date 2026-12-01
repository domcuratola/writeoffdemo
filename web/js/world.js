'use strict';
// Game state and map logic. This follows RPG Maker XP's own Game_* scripts
// step for step so events, movement and timing behave as they do in the
// original engine. Coordinates: 128 "real" units per tile, 32 pixels per tile.

const G = {
  temp: null, system: null, switches: null, variables: null, selfSwitches: null,
  screen: null, map: null, player: null,
};

function createGameObjects() {
  G.temp = new GameTemp();
  G.system = new GameSystem();
  G.switches = [];
  G.variables = [];
  G.selfSwitches = {};
  G.screen = new GameScreen();
  G.map = new GameMap();
  G.player = new GamePlayer();
}

function systemSe(role) {
  const se = DATA.system.se[role];
  if (se) Sound.se(se, role);
}

class GameTemp {
  constructor() {
    this.message_text = null;
    this.message_proc = null;
    this.choice_start = 99;
    this.choice_max = 0;
    this.choice_cancel_type = 0;
    this.choice_proc = null;
    this.common_event_id = 0;
    this.player_transferring = false;
    this.player_new_map_id = 0;
    this.player_new_x = 0;
    this.player_new_y = 0;
    this.player_new_direction = 0;
    this.transition_processing = false;
    this.transition_name = '';
    this.message_window_showing = false;
    this.menu_calling = false;
    this.to_title = false;
  }
}

class GameSystem {
  constructor() {
    this.map_interpreter = new Interpreter(0, true);
    this.playing_bgm = null;
    this.playing_bgs = null;
    this.memorized_bgm = null;
    this.memorized_bgs = null;
    this.message_position = 2;
    this.message_frame = 0;
    this.menu_disabled = false;
    this.save_disabled = false;
    this.timer = 0;
    this.timer_working = false;
  }
  bgm_play(bgm) { this.playing_bgm = bgm || null; Sound.playLoop('bgm', bgm); }
  bgm_stop() { Sound.stopLoop('bgm'); }
  bgm_fade(seconds) { this.playing_bgm = null; Sound.fadeLoop('bgm', seconds); }
  bgm_memorize() { this.memorized_bgm = this.playing_bgm; }
  bgm_restore() { this.bgm_play(this.memorized_bgm); }
  bgs_play(bgs) { this.playing_bgs = bgs || null; Sound.playLoop('bgs', bgs); }
  bgs_fade(seconds) { this.playing_bgs = null; Sound.fadeLoop('bgs', seconds); }
  bgs_memorize() { this.memorized_bgs = this.playing_bgs; }
  bgs_restore() { this.bgs_play(this.memorized_bgs); }
  me_play(me) { Sound.playMe(me); }
  se_play(se) { Sound.se(se); }
  update() {
    PathFinder.update();
    if (this.timer_working && this.timer > 0) this.timer--;
  }
}

class GamePicture {
  constructor(number) {
    this.number = number;
    this.erase();
  }
  erase() {
    this.name = '';
    this.origin = 0;
    this.x = 0; this.y = 0;
    this.zoom_x = 100; this.zoom_y = 100;
    this.opacity = 255;
    this.blend_type = 1;
    this.duration = 0;
    this.target_x = 0; this.target_y = 0;
    this.target_zoom_x = 100; this.target_zoom_y = 100;
    this.target_opacity = 255;
    this.angle = 0;
    this.rotate_speed = 0;
  }
  show(name, origin, x, y, zoom_x, zoom_y, opacity, blend_type) {
    this.name = name;
    this.origin = origin;
    this.x = x; this.y = y;
    this.zoom_x = zoom_x; this.zoom_y = zoom_y;
    this.opacity = opacity;
    this.blend_type = blend_type;
    this.duration = 0;
    this.target_x = x; this.target_y = y;
    this.target_zoom_x = zoom_x; this.target_zoom_y = zoom_y;
    this.target_opacity = opacity;
    this.angle = 0;
    this.rotate_speed = 0;
  }
  move(duration, origin, x, y, zoom_x, zoom_y, opacity, blend_type) {
    this.duration = duration;
    this.origin = origin;
    this.target_x = x; this.target_y = y;
    this.target_zoom_x = zoom_x; this.target_zoom_y = zoom_y;
    this.target_opacity = opacity;
    this.blend_type = blend_type;
  }
  rotate(speed) { this.rotate_speed = speed; }
  update() {
    if (this.duration >= 1) {
      const d = this.duration;
      this.x = (this.x * (d - 1) + this.target_x) / d;
      this.y = (this.y * (d - 1) + this.target_y) / d;
      this.zoom_x = (this.zoom_x * (d - 1) + this.target_zoom_x) / d;
      this.zoom_y = (this.zoom_y * (d - 1) + this.target_zoom_y) / d;
      this.opacity = (this.opacity * (d - 1) + this.target_opacity) / d;
      this.duration--;
    }
    if (this.rotate_speed !== 0) {
      this.angle = (((this.angle + this.rotate_speed / 2) % 360) + 360) % 360;
    }
  }
}

class GameScreen {
  constructor() {
    this.tone = [0, 0, 0, 0];
    this.tone_target = [0, 0, 0, 0];
    this.tone_duration = 0;
    this.flash_color = [0, 0, 0, 0];
    this.flash_duration = 0;
    this.shake_power = 0;
    this.shake_speed = 0;
    this.shake_duration = 0;
    this.shake_direction = 1;
    this.shake = 0;
    this.pictures = [null];
    for (let i = 1; i <= 50; i++) this.pictures.push(new GamePicture(i));
  }
  start_tone_change(tone, duration) {
    this.tone_target = tone.slice();
    this.tone_duration = duration;
    if (duration === 0) this.tone = tone.slice();
  }
  start_flash(color, duration) {
    this.flash_color = color.slice();
    this.flash_duration = duration;
  }
  start_shake(power, speed, duration) {
    this.shake_power = power;
    this.shake_speed = speed;
    this.shake_duration = duration;
  }
  update() {
    if (this.tone_duration >= 1) {
      const d = this.tone_duration;
      for (let i = 0; i < 4; i++) this.tone[i] = (this.tone[i] * (d - 1) + this.tone_target[i]) / d;
      this.tone_duration--;
    }
    if (this.flash_duration >= 1) {
      const d = this.flash_duration;
      this.flash_color[3] = this.flash_color[3] * (d - 1) / d;
      this.flash_duration--;
    }
    if (this.shake_duration >= 1 || this.shake !== 0) {
      const delta = (this.shake_power * this.shake_speed * this.shake_direction) / 10;
      if (this.shake_duration <= 1 && this.shake * (this.shake + delta) < 0) this.shake = 0;
      else this.shake += delta;
      if (this.shake > this.shake_power * 2) this.shake_direction = -1;
      if (this.shake < -this.shake_power * 2) this.shake_direction = 1;
      if (this.shake_duration >= 1) this.shake_duration--;
    }
    for (let i = 1; i <= 50; i++) this.pictures[i].update();
  }
}

// ---------------------------------------------------------------------------
// Characters
// ---------------------------------------------------------------------------
class GameCharacter {
  constructor() {
    this.id = 0;
    this.x = 0; this.y = 0;
    this.real_x = 0; this.real_y = 0;
    this.tile_id = 0;
    this.character_name = '';
    this.character_hue = 0;
    this.opacity = 255;
    this.blend_type = 0;
    this.direction = 2;
    this.pattern = 0;
    this.move_route_forcing = false;
    this.through = false;
    this.transparent = false;
    this.original_direction = 2;
    this.original_pattern = 0;
    this.move_type = 0;
    this.move_speed = 4;
    this.move_frequency = 6;
    this.move_route = null;
    this.move_route_index = 0;
    this.original_move_route = null;
    this.original_move_route_index = 0;
    this.walk_anime = true;
    this.step_anime = false;
    this.direction_fix = false;
    this.always_on_top = false;
    this.anime_count = 0;
    this.stop_count = 0;
    this.jump_count = 0;
    this.jump_peak = 0;
    this.wait_count = 0;
    this.locked = false;
    this.prelock_direction = 0;
    this.starting = false;
    this.path_targets = null;
  }

  get isPlayer() { return this === G.player; }
  moving() { return this.real_x !== this.x * 128 || this.real_y !== this.y * 128; }
  jumping() { return this.jump_count > 0; }

  straighten() {
    if (this.walk_anime || this.step_anime) this.pattern = 0;
    this.anime_count = 0;
    this.prelock_direction = 0;
  }

  force_move_route(route) {
    if (this.original_move_route === null) {
      this.original_move_route = this.move_route;
      this.original_move_route_index = this.move_route_index;
    }
    this.move_route = route;
    this.move_route_index = 0;
    this.move_route_forcing = true;
    this.prelock_direction = 0;
    this.wait_count = 0;
    this.move_type_custom();
  }

  passable(x, y, d) {
    const new_x = x + (d === 6 ? 1 : d === 4 ? -1 : 0);
    const new_y = y + (d === 2 ? 1 : d === 8 ? -1 : 0);
    if (!G.map.valid(new_x, new_y)) return false;
    if (this.through) return true;
    if (!G.map.passable(x, y, d, this)) return false;
    if (!G.map.passable(new_x, new_y, 10 - d)) return false;
    for (const event of G.map.eventList) {
      if (event.x === new_x && event.y === new_y && !event.through) {
        if (!this.isPlayer) return false;
        if (event.character_name !== '') return false;
      }
    }
    if (G.player.x === new_x && G.player.y === new_y && !G.player.through) {
      if (this.character_name !== '') return false;
    }
    return true;
  }

  lock() {
    if (this.locked) return;
    this.prelock_direction = this.direction;
    this.turn_toward_player();
    this.locked = true;
  }

  unlock() {
    if (!this.locked) return;
    this.locked = false;
    if (!this.direction_fix && this.prelock_direction !== 0) this.direction = this.prelock_direction;
  }

  moveto(x, y) {
    const w = G.map.width, h = G.map.height;
    this.x = ((x % w) + w) % w;
    this.y = ((y % h) + h) % h;
    this.real_x = this.x * 128;
    this.real_y = this.y * 128;
    this.prelock_direction = 0;
  }

  screen_x() { return idiv(this.real_x - G.map.display_x + 3, 4) + 16; }

  screen_y() {
    const y = idiv(this.real_y - G.map.display_y + 3, 4) + 32;
    const n = Math.abs(this.jump_count - this.jump_peak);
    return y - idiv(this.jump_peak * this.jump_peak - n * n, 2);
  }

  screen_z(height) {
    if (this.always_on_top) return 999;
    const z = idiv(this.real_y - G.map.display_y + 3, 4) + 32;
    if (this.tile_id > 0) return z + (G.map.priorities[this.tile_id] || 0) * 32;
    return z + (height > 32 ? 31 : 0);
  }

  // --- per-frame update ----------------------------------------------------
  update() {
    this.update_character();
    this.update_path_target();
  }

  update_character() {
    if (this.jumping()) this.update_jump();
    else if (this.moving()) this.update_move();
    else this.update_stop();
    if (this.anime_count > 18 - this.move_speed * 2) {
      if (!this.step_anime && this.stop_count > 0) this.pattern = this.original_pattern;
      else this.pattern = (this.pattern + 1) % 4;
      this.anime_count = 0;
    }
    if (this.wait_count > 0) { this.wait_count--; return; }
    if (this.move_route_forcing) { this.move_type_custom(); return; }
    if (this.starting || this.locked) return;
    if (this.stop_count > (40 - this.move_frequency * 2) * (6 - this.move_frequency)) {
      if (this.move_type === 1) this.move_type_random();
      else if (this.move_type === 2) this.move_type_toward_player();
      else if (this.move_type === 3) this.move_type_custom();
    }
  }

  update_jump() {
    this.jump_count--;
    this.real_x = idiv(this.real_x * this.jump_count + this.x * 128, this.jump_count + 1);
    this.real_y = idiv(this.real_y * this.jump_count + this.y * 128, this.jump_count + 1);
  }

  update_move() {
    const distance = Math.pow(2, this.move_speed);
    if (this.y * 128 > this.real_y) this.real_y = Math.min(this.real_y + distance, this.y * 128);
    if (this.x * 128 < this.real_x) this.real_x = Math.max(this.real_x - distance, this.x * 128);
    if (this.x * 128 > this.real_x) this.real_x = Math.min(this.real_x + distance, this.x * 128);
    if (this.y * 128 < this.real_y) this.real_y = Math.max(this.real_y - distance, this.y * 128);
    if (this.walk_anime) this.anime_count += 1.5;
    else if (this.step_anime) this.anime_count += 1;
  }

  update_stop() {
    if (this.step_anime) this.anime_count += 1;
    else if (this.pattern !== this.original_pattern) this.anime_count += 1.5;
    if (!(this.starting || this.locked)) this.stop_count++;
  }

  move_type_random() {
    const r = rand(6);
    if (r <= 3) this.move_random();
    else if (r === 4) this.move_forward();
    else this.stop_count = 0;
  }

  move_type_toward_player() {
    const sx = this.x - G.player.x;
    const sy = this.y - G.player.y;
    if (sx + sy >= 20) { this.move_random(); return; }
    const r = rand(6);
    if (r <= 3) this.move_toward_player();
    else if (r === 4) this.move_random();
    else this.move_forward();
  }

  move_type_custom() {
    if (this.jumping() || this.moving()) return;
    const route = this.move_route;
    if (!route) return;
    while (this.move_route_index < route.list.length) {
      const command = route.list[this.move_route_index];
      const code = command.code;
      const p = command.parameters || [];
      if (code === 0) {
        if (route.repeat) {
          this.move_route_index = 0;
        } else {
          if (this.move_route_forcing) {
            this.move_route_forcing = false;
            this.move_route = this.original_move_route;
            this.move_route_index = this.original_move_route_index;
            this.original_move_route = null;
          }
          this.stop_count = 0;
        }
        return;
      }
      if (code <= 14) {
        switch (code) {
          case 1: this.move_down(); break;
          case 2: this.move_left(); break;
          case 3: this.move_right(); break;
          case 4: this.move_up(); break;
          case 5: this.move_lower_left(); break;
          case 6: this.move_lower_right(); break;
          case 7: this.move_upper_left(); break;
          case 8: this.move_upper_right(); break;
          case 9: this.move_random(); break;
          case 10: this.move_toward_player(); break;
          case 11: this.move_away_from_player(); break;
          case 12: this.move_forward(); break;
          case 13: this.move_backward(); break;
          case 14: this.jump(p[0], p[1]); break;
        }
        if (!route.skippable && !this.moving() && !this.jumping()) return;
        this.move_route_index++;
        return;
      }
      if (code === 15) {
        this.wait_count = p[0] * 2 - 1;
        this.move_route_index++;
        return;
      }
      if (code <= 26) {
        switch (code) {
          case 16: this.turn_down(); break;
          case 17: this.turn_left(); break;
          case 18: this.turn_right(); break;
          case 19: this.turn_up(); break;
          case 20: this.turn_right_90(); break;
          case 21: this.turn_left_90(); break;
          case 22: this.turn_180(); break;
          case 23: this.turn_right_or_left_90(); break;
          case 24: this.turn_random(); break;
          case 25: this.turn_toward_player(); break;
          case 26: this.turn_away_from_player(); break;
        }
        this.move_route_index++;
        return;
      }
      switch (code) {
        case 27: G.switches[p[0]] = true; G.map.need_refresh = true; break;
        case 28: G.switches[p[0]] = false; G.map.need_refresh = true; break;
        case 29: this.move_speed = p[0]; break;
        case 30: this.move_frequency = p[0]; break;
        case 31: this.walk_anime = true; break;
        case 32: this.walk_anime = false; break;
        case 33: this.step_anime = true; break;
        case 34: this.step_anime = false; break;
        case 35: this.direction_fix = true; break;
        case 36: this.direction_fix = false; break;
        case 37: this.through = true; break;
        case 38: this.through = false; break;
        case 39: this.always_on_top = true; break;
        case 40: this.always_on_top = false; break;
        case 41:
          this.tile_id = 0;
          this.character_name = p[0];
          this.character_hue = p[1];
          if (this.original_direction !== p[2]) {
            this.direction = p[2];
            this.original_direction = p[2];
            this.prelock_direction = 0;
          }
          if (this.original_pattern !== p[3]) {
            this.pattern = p[3];
            this.original_pattern = p[3];
          }
          break;
        case 42: this.opacity = p[0]; break;
        case 43: this.blend_type = p[0]; break;
        case 44: G.system.se_play(p[0]); break;
        case 45: runScript(String(p[0]), 'move route'); break;
      }
      this.move_route_index++;
    }
  }

  increase_steps() { this.stop_count = 0; }

  // --- movement -----------------------------------------------------------
  move_down(turn = true) {
    if (turn) this.turn_down();
    if (this.passable(this.x, this.y, 2)) { this.turn_down(); this.y++; this.increase_steps(); }
    else this.check_event_trigger_touch(this.x, this.y + 1);
  }
  move_left(turn = true) {
    if (turn) this.turn_left();
    if (this.passable(this.x, this.y, 4)) { this.turn_left(); this.x--; this.increase_steps(); }
    else this.check_event_trigger_touch(this.x - 1, this.y);
  }
  move_right(turn = true) {
    if (turn) this.turn_right();
    if (this.passable(this.x, this.y, 6)) { this.turn_right(); this.x++; this.increase_steps(); }
    else this.check_event_trigger_touch(this.x + 1, this.y);
  }
  move_up(turn = true) {
    if (turn) this.turn_up();
    if (this.passable(this.x, this.y, 8)) { this.turn_up(); this.y--; this.increase_steps(); }
    else this.check_event_trigger_touch(this.x, this.y - 1);
  }
  move_lower_left() {
    if (!this.direction_fix) this.direction = this.direction === 6 ? 4 : this.direction === 8 ? 2 : this.direction;
    if ((this.passable(this.x, this.y, 2) && this.passable(this.x, this.y + 1, 4)) ||
        (this.passable(this.x, this.y, 4) && this.passable(this.x - 1, this.y, 2))) {
      this.x--; this.y++; this.increase_steps();
    }
  }
  move_lower_right() {
    if (!this.direction_fix) this.direction = this.direction === 4 ? 6 : this.direction === 8 ? 2 : this.direction;
    if ((this.passable(this.x, this.y, 2) && this.passable(this.x, this.y + 1, 6)) ||
        (this.passable(this.x, this.y, 6) && this.passable(this.x + 1, this.y, 2))) {
      this.x++; this.y++; this.increase_steps();
    }
  }
  move_upper_left() {
    if (!this.direction_fix) this.direction = this.direction === 6 ? 4 : this.direction === 2 ? 8 : this.direction;
    if ((this.passable(this.x, this.y, 8) && this.passable(this.x, this.y - 1, 4)) ||
        (this.passable(this.x, this.y, 4) && this.passable(this.x - 1, this.y, 8))) {
      this.x--; this.y--; this.increase_steps();
    }
  }
  move_upper_right() {
    if (!this.direction_fix) this.direction = this.direction === 4 ? 6 : this.direction === 2 ? 8 : this.direction;
    if ((this.passable(this.x, this.y, 8) && this.passable(this.x, this.y - 1, 6)) ||
        (this.passable(this.x, this.y, 6) && this.passable(this.x + 1, this.y, 8))) {
      this.x++; this.y--; this.increase_steps();
    }
  }
  move_random() {
    switch (rand(4)) {
      case 0: this.move_down(false); break;
      case 1: this.move_left(false); break;
      case 2: this.move_right(false); break;
      case 3: this.move_up(false); break;
    }
  }
  move_toward_player() {
    const sx = this.x - G.player.x;
    const sy = this.y - G.player.y;
    if (sx === 0 && sy === 0) return;
    let abs_sx = Math.abs(sx), abs_sy = Math.abs(sy);
    if (abs_sx === abs_sy) { if (rand(2) === 0) abs_sx++; else abs_sy++; }
    if (abs_sx > abs_sy) {
      if (sx > 0) this.move_left(); else this.move_right();
      if (!this.moving() && sy !== 0) { if (sy > 0) this.move_up(); else this.move_down(); }
    } else {
      if (sy > 0) this.move_up(); else this.move_down();
      if (!this.moving() && sx !== 0) { if (sx > 0) this.move_left(); else this.move_right(); }
    }
  }
  move_away_from_player() {
    const sx = this.x - G.player.x;
    const sy = this.y - G.player.y;
    if (sx === 0 && sy === 0) return;
    let abs_sx = Math.abs(sx), abs_sy = Math.abs(sy);
    if (abs_sx === abs_sy) { if (rand(2) === 0) abs_sx++; else abs_sy++; }
    if (abs_sx > abs_sy) {
      if (sx > 0) this.move_right(); else this.move_left();
      if (!this.moving() && sy !== 0) { if (sy > 0) this.move_down(); else this.move_up(); }
    } else {
      if (sy > 0) this.move_down(); else this.move_up();
      if (!this.moving() && sx !== 0) { if (sx > 0) this.move_right(); else this.move_left(); }
    }
  }
  move_forward() {
    switch (this.direction) {
      case 2: this.move_down(false); break;
      case 4: this.move_left(false); break;
      case 6: this.move_right(false); break;
      case 8: this.move_up(false); break;
    }
  }
  move_backward() {
    const last = this.direction_fix;
    this.direction_fix = true;
    switch (this.direction) {
      case 2: this.move_up(false); break;
      case 4: this.move_right(false); break;
      case 6: this.move_left(false); break;
      case 8: this.move_down(false); break;
    }
    this.direction_fix = last;
  }
  jump(x_plus, y_plus) {
    if (x_plus !== 0 || y_plus !== 0) {
      if (Math.abs(x_plus) > Math.abs(y_plus)) { if (x_plus < 0) this.turn_left(); else this.turn_right(); }
      else if (y_plus < 0) this.turn_up(); else this.turn_down();
    }
    const new_x = this.x + x_plus;
    const new_y = this.y + y_plus;
    if ((x_plus === 0 && y_plus === 0) || this.passable(new_x, new_y, 0)) {
      this.straighten();
      this.x = new_x;
      this.y = new_y;
      const distance = Math.round(Math.sqrt(x_plus * x_plus + y_plus * y_plus));
      this.jump_peak = 10 + distance - this.move_speed;
      this.jump_count = this.jump_peak * 2;
      this.stop_count = 0;
    }
  }

  turn_down() { if (!this.direction_fix) { this.direction = 2; this.stop_count = 0; } }
  turn_left() { if (!this.direction_fix) { this.direction = 4; this.stop_count = 0; } }
  turn_right() { if (!this.direction_fix) { this.direction = 6; this.stop_count = 0; } }
  turn_up() { if (!this.direction_fix) { this.direction = 8; this.stop_count = 0; } }
  turn_right_90() {
    switch (this.direction) {
      case 2: this.turn_left(); break;
      case 4: this.turn_up(); break;
      case 6: this.turn_down(); break;
      case 8: this.turn_right(); break;
    }
  }
  turn_left_90() {
    switch (this.direction) {
      case 2: this.turn_right(); break;
      case 4: this.turn_down(); break;
      case 6: this.turn_up(); break;
      case 8: this.turn_left(); break;
    }
  }
  turn_180() {
    switch (this.direction) {
      case 2: this.turn_up(); break;
      case 4: this.turn_right(); break;
      case 6: this.turn_left(); break;
      case 8: this.turn_down(); break;
    }
  }
  turn_right_or_left_90() { if (rand(2) === 0) this.turn_right_90(); else this.turn_left_90(); }
  turn_random() {
    switch (rand(4)) {
      case 0: this.turn_up(); break;
      case 1: this.turn_right(); break;
      case 2: this.turn_left(); break;
      case 3: this.turn_down(); break;
    }
  }
  turn_toward_player() {
    const sx = this.x - G.player.x;
    const sy = this.y - G.player.y;
    if (sx === 0 && sy === 0) return;
    if (Math.abs(sx) > Math.abs(sy)) { if (sx > 0) this.turn_left(); else this.turn_right(); }
    else if (sy > 0) this.turn_up(); else this.turn_down();
  }
  turn_away_from_player() {
    const sx = this.x - G.player.x;
    const sy = this.y - G.player.y;
    if (sx === 0 && sy === 0) return;
    if (Math.abs(sx) > Math.abs(sy)) { if (sx > 0) this.turn_right(); else this.turn_left(); }
    else if (sy > 0) this.turn_down(); else this.turn_up();
  }

  check_event_trigger_touch() { return false; }

  // --- path finder hooks (see PathFinder below) ----------------------------
  add_path_target(target) {
    if (!this.path_targets) this.path_targets = [];
    this.path_targets.push(target);
  }
  clear_path_target() { this.path_targets = null; }
  next_path_target() {
    if (this.path_targets.length <= 1) this.clear_path_target();
    else this.path_targets.shift();
  }
  has_path_target() { return !!this.path_targets && this.path_targets.length > 0; }
  set_found_path(path) {
    if (!path.length) return;
    const list = path.map(dir => ({ code: dir, parameters: [] }));
    list.push({ code: 0, parameters: [] });
    this.force_move_route({ repeat: false, skippable: false, list });
  }
  set_found_step(path) {
    if (!path.length) return;
    this.force_move_route({
      repeat: false, skippable: false,
      list: [{ code: path[0], parameters: [] }, { code: 0, parameters: [] }],
    });
  }
  update_path_target() {
    if (this.moving() || !this.has_path_target() || this.jumping()) return;
    const t = this.path_targets[0];
    let check;
    if (Math.abs(this.x - t.x) + Math.abs(this.y - t.y) <= t.range) {
      this.next_path_target();
      check = true;
    } else {
      check = t.dynamic;
    }
    if (check && this.has_path_target()) {
      const next = this.path_targets[0];
      if (next.immediate) PathFinder._find(this, next, false);
      else PathFinder._request(this, next, false);
    }
  }
}

class GameEvent extends GameCharacter {
  constructor(map_id, event) {
    super();
    this.map_id = map_id;
    this.event = event;
    this.id = event.id;
    this.erased = false;
    this.starting = false;
    this.through = true;
    this.page = undefined;
    this.trigger = null;
    this.list = null;
    this.interpreter = null;
    this.moveto(event.x, event.y);
    this.refresh();
  }

  clear_starting() { this.starting = false; }

  over_trigger() {
    if (this.character_name !== '' && !this.through) return false;
    if (!G.map.passable(this.x, this.y, 0)) return false;
    return true;
  }

  start() { if (this.list && this.list.length > 1) this.starting = true; }

  erase() { this.erased = true; this.refresh(); }

  refresh() {
    let new_page = null;
    if (!this.erased) {
      const pages = this.event.pages;
      for (let i = pages.length - 1; i >= 0; i--) {
        const c = pages[i].condition;
        if (c.switch1_valid && G.switches[c.switch1_id] !== true) continue;
        if (c.switch2_valid && G.switches[c.switch2_id] !== true) continue;
        if (c.variable_valid && (G.variables[c.variable_id] || 0) < c.variable_value) continue;
        if (c.self_switch_valid &&
            G.selfSwitches[this.map_id + ',' + this.id + ',' + c.self_switch_ch] !== true) continue;
        new_page = pages[i];
        break;
      }
    }
    if (new_page === this.page) return;
    this.page = new_page;
    this.clear_starting();
    if (new_page === null) {
      this.tile_id = 0;
      this.character_name = '';
      this.character_hue = 0;
      this.move_type = 0;
      this.through = true;
      this.trigger = null;
      this.list = null;
      this.interpreter = null;
      return;
    }
    const g = new_page.graphic;
    this.tile_id = g.tile_id;
    this.character_name = g.character_name;
    this.character_hue = g.character_hue;
    if (this.original_direction !== g.direction) {
      this.direction = g.direction;
      this.original_direction = g.direction;
      this.prelock_direction = 0;
    }
    if (this.original_pattern !== g.pattern) {
      this.pattern = g.pattern;
      this.original_pattern = g.pattern;
    }
    this.opacity = g.opacity;
    this.blend_type = g.blend_type;
    this.move_type = new_page.move_type;
    this.move_speed = new_page.move_speed;
    this.move_frequency = new_page.move_frequency;
    this.move_route = new_page.move_route;
    this.move_route_index = 0;
    this.move_route_forcing = false;
    this.walk_anime = new_page.walk_anime;
    this.step_anime = new_page.step_anime;
    this.direction_fix = new_page.direction_fix;
    this.through = new_page.through;
    this.always_on_top = new_page.always_on_top;
    this.trigger = new_page.trigger;
    this.list = new_page.list;
    this.interpreter = this.trigger === 4 ? new Interpreter() : null;
    this.check_event_trigger_auto();
  }

  check_event_trigger_touch(x, y) {
    if (G.system.map_interpreter.running()) return;
    if (this.trigger === 2 && x === G.player.x && y === G.player.y) {
      if (!this.jumping() && !this.over_trigger()) this.start();
    }
  }

  check_event_trigger_auto() {
    if (this.trigger === 2 && this.x === G.player.x && this.y === G.player.y) {
      if (!this.jumping() && this.over_trigger()) this.start();
    }
    if (this.trigger === 3) this.start();
  }

  update() {
    super.update();
    this.check_event_trigger_auto();
    if (this.interpreter) {
      if (!this.interpreter.running()) this.interpreter.setup(this.list, this.id);
      this.interpreter.update();
    }
  }
}

class GamePlayer extends GameCharacter {
  center(x, y) {
    const max_x = (G.map.width - 20) * 128;
    const max_y = (G.map.height - 15) * 128;
    G.map.display_x = Math.max(0, Math.min(x * 128 - GamePlayer.CENTER_X, max_x));
    G.map.display_y = Math.max(0, Math.min(y * 128 - GamePlayer.CENTER_Y, max_y));
  }

  moveto(x, y) {
    super.moveto(x, y);
    this.center(x, y);
  }

  refresh() {
    const actor = DATA.actors[DATA.system.party_members[0]];
    if (!actor) {
      this.character_name = '';
      this.character_hue = 0;
      return;
    }
    this.character_name = actor.character_name;
    this.character_hue = actor.character_hue;
    this.opacity = 255;
    this.blend_type = 0;
  }

  check_event_trigger_here(triggers) {
    let result = false;
    if (G.system.map_interpreter.running()) return result;
    for (const event of G.map.eventList) {
      if (event.x === this.x && event.y === this.y && triggers.includes(event.trigger)) {
        if (!event.jumping() && event.over_trigger()) { event.start(); result = true; }
      }
    }
    return result;
  }

  check_event_trigger_there(triggers) {
    let result = false;
    if (G.system.map_interpreter.running()) return result;
    const dx = this.direction === 6 ? 1 : this.direction === 4 ? -1 : 0;
    const dy = this.direction === 2 ? 1 : this.direction === 8 ? -1 : 0;
    let new_x = this.x + dx;
    let new_y = this.y + dy;
    const scan = () => {
      for (const event of G.map.eventList) {
        if (event.x === new_x && event.y === new_y && triggers.includes(event.trigger)) {
          if (!event.jumping() && !event.over_trigger()) { event.start(); result = true; }
        }
      }
    };
    scan();
    if (!result && G.map.counter(new_x, new_y)) {     // talk across a counter
      new_x += dx;
      new_y += dy;
      scan();
    }
    return result;
  }

  check_event_trigger_touch(x, y) {
    let result = false;
    if (G.system.map_interpreter.running()) return result;
    for (const event of G.map.eventList) {
      if (event.x === x && event.y === y && (event.trigger === 1 || event.trigger === 2)) {
        if (!event.jumping() && !event.over_trigger()) { event.start(); result = true; }
      }
    }
    return result;
  }

  update() {
    const last_moving = this.moving();
    if (!(this.moving() || G.system.map_interpreter.running() ||
          this.move_route_forcing || G.temp.message_window_showing)) {
      switch (Input.dir4()) {
        case 2: this.move_down(); break;
        case 4: this.move_left(); break;
        case 6: this.move_right(); break;
        case 8: this.move_up(); break;
      }
    }
    const last_real_x = this.real_x;
    const last_real_y = this.real_y;
    super.update();
    const map = G.map;
    if (this.real_y > last_real_y && this.real_y - map.display_y > GamePlayer.CENTER_Y) {
      map.scroll_down(this.real_y - last_real_y);
    }
    if (this.real_x < last_real_x && this.real_x - map.display_x < GamePlayer.CENTER_X) {
      map.scroll_left(last_real_x - this.real_x);
    }
    if (this.real_x > last_real_x && this.real_x - map.display_x > GamePlayer.CENTER_X) {
      map.scroll_right(this.real_x - last_real_x);
    }
    if (this.real_y < last_real_y && this.real_y - map.display_y < GamePlayer.CENTER_Y) {
      map.scroll_up(last_real_y - this.real_y);
    }
    if (!this.moving()) {
      if (last_moving) this.check_event_trigger_here([1, 2]);
      if (Input.trigger(Input.C) || Input.tap) {
        this.check_event_trigger_here([0]);
        this.check_event_trigger_there([0, 1, 2]);
      }
    }
  }
}
GamePlayer.CENTER_X = (320 - 16) * 4;
GamePlayer.CENTER_Y = (240 - 16) * 4;

class GameCommonEvent {
  constructor(data) {
    this.data = data;
    this.interpreter = null;
    this.refresh();
  }
  refresh() {
    if (this.data.trigger === 2 && G.switches[this.data.switch_id] === true) {
      if (!this.interpreter) this.interpreter = new Interpreter();
    } else {
      this.interpreter = null;
    }
  }
  update() {
    if (!this.interpreter) return;
    if (!this.interpreter.running()) this.interpreter.setup(this.data.list, 0);
    this.interpreter.update();
  }
}

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------
class GameMap {
  constructor() {
    this.map_id = 0;
    this.map = null;
    this.display_x = 0;
    this.display_y = 0;
    this.need_refresh = false;
    this.events = {};
    this.eventList = [];
    this.common_events = [];
    this.passages = [];
    this.priorities = [];
    this.tileset_name = '';
    this.scroll_direction = 2;
    this.scroll_rest = 0;
    this.scroll_speed = 4;
  }

  setup(map_id) {
    PathFinder.clear();
    const map = DATA.maps[map_id];
    if (!map) throw new Error('Map ' + map_id + ' is not in the converted game data.');
    const tileset = DATA.tilesets[map.tileset_id] || { tileset_name: '', passages: [], priorities: [] };
    this.map_id = map_id;
    this.map = map;
    this.tileset_name = tileset.tileset_name;
    this.passages = tileset.passages;
    this.priorities = tileset.priorities;
    this.display_x = 0;
    this.display_y = 0;
    this.need_refresh = false;
    this.events = {};
    this.eventList = [];
    const ids = Object.keys(map.events).map(Number).sort((a, b) => a - b);
    for (const id of ids) {
      const event = new GameEvent(map_id, map.events[id]);
      this.events[id] = event;
      this.eventList.push(event);
    }
    this.common_events = DATA.common_events.filter(Boolean).map(ce => new GameCommonEvent(ce));
    this.scroll_direction = 2;
    this.scroll_rest = 0;
    this.scroll_speed = 4;
  }

  get width() { return this.map.width; }
  get height() { return this.map.height; }

  tile(x, y, z) {
    const w = this.map.width, h = this.map.height;
    return this.map.data[x + y * w + z * w * h];
  }

  autoplay() {
    if (this.map.autoplay_bgm) G.system.bgm_play(this.map.bgm);
    if (this.map.autoplay_bgs) G.system.bgs_play(this.map.bgs);
  }

  refresh() {
    if (this.map_id > 0) {
      for (const event of this.eventList) event.refresh();
      for (const ce of this.common_events) ce.refresh();
    }
    this.need_refresh = false;
  }

  scroll_down(d) { this.display_y = Math.min(this.display_y + d, (this.height - 15) * 128); }
  scroll_left(d) { this.display_x = Math.max(this.display_x - d, 0); }
  scroll_right(d) { this.display_x = Math.min(this.display_x + d, (this.width - 20) * 128); }
  scroll_up(d) { this.display_y = Math.max(this.display_y - d, 0); }

  valid(x, y) { return x >= 0 && x < this.width && y >= 0 && y < this.height; }

  // d: 2/4/6/8 for a direction, 0 or 10 for "any"
  passable(x, y, d, self_event) {
    if (!this.valid(x, y)) return false;
    const bit = (d === 2 || d === 4 || d === 6 || d === 8) ? (1 << (d / 2 - 1)) : 0;
    for (const event of this.eventList) {
      if (event !== self_event && event.x === x && event.y === y && !event.through) {
        const pass = this.passages[event.tile_id] || 0;
        if (pass & bit) return false;
        if ((pass & 0x0f) === 0x0f) return false;
        if (this.priorities[event.tile_id] === 0) return true;
      }
    }
    for (let i = 2; i >= 0; i--) {
      const tile_id = this.tile(x, y, i);
      if (tile_id == null) return false;
      const pass = this.passages[tile_id] || 0;
      if (pass & bit) return false;
      if ((pass & 0x0f) === 0x0f) return false;
      if (this.priorities[tile_id] === 0) return true;
    }
    return true;
  }

  counter(x, y) {
    if (!this.valid(x, y)) return false;
    for (let i = 2; i >= 0; i--) {
      const tile_id = this.tile(x, y, i);
      if (tile_id == null) return false;
      if (((this.passages[tile_id] || 0) & 0x80) === 0x80) return true;
    }
    return false;
  }

  start_scroll(direction, distance, speed) {
    this.scroll_direction = direction;
    this.scroll_rest = distance * 128;
    this.scroll_speed = speed;
  }
  scrolling() { return this.scroll_rest > 0; }

  update() {
    if (this.need_refresh) this.refresh();
    if (this.scroll_rest > 0) {
      const distance = Math.pow(2, this.scroll_speed);
      switch (this.scroll_direction) {
        case 2: this.scroll_down(distance); break;
        case 4: this.scroll_left(distance); break;
        case 6: this.scroll_right(distance); break;
        case 8: this.scroll_up(distance); break;
      }
      this.scroll_rest -= distance;
    }
    for (const event of this.eventList) event.update();
    for (const ce of this.common_events) ce.update();
  }
}

// ---------------------------------------------------------------------------
// Path finding for the game's PathFinder.find(...) script calls.
// Behaviour follows "Lagless Path Finder" by Blizzard (Boris Mikic), which the
// original project uses; that script is licensed under the BSD License 2.0.
// ---------------------------------------------------------------------------
const PathFinder = {
  MAX_NODES_PER_FRAME: 50,
  DIRS: [[0, 1, 1], [-1, 0, 2], [1, 0, 3], [0, -1, 4]],   // dx, dy, move code
  OFFSETS: [[0, 0], [0, 1], [-1, 0], [1, 0], [0, -1]],
  requests: new Map(),

  clear() { this.requests = new Map(); },

  find(char, target, range, pass) { return this._call(char, target, range, pass, false, true); },
  dyn_find(char, target, range, pass) { return this._call(char, target, range, pass, true, true); },
  request(char, target, range, pass) { return this._call(char, target, range, pass, false, false); },
  dyn_request(char, target, range, pass) { return this._call(char, target, range, pass, true, false); },

  _call(char, target, range, pass, dynamic, immediate) {
    if (range == null || range < 0) range = 0;
    if (typeof char === 'number') char = char > 0 ? G.map.events[char] : G.player;
    if (!char) { warnOnce('PathFinder: the character to move does not exist on this map'); return true; }
    const t = { x: target[0], y: target[1], range, pass: !!pass, dynamic, immediate };
    if (immediate) this._find(char, t, true);
    else this._request(char, t, true);
    return true;
  },

  _newRequest(char, target) {
    const req = {
      sx: char.x, sy: char.y, target,
      w: G.map.width, h: G.map.height,
      open: new Map(),
      closed: new Int8Array(G.map.width * G.map.height),
    };
    req.open.set(char.x + ',' + char.y + ',0', { x: char.x, y: char.y, c: 0, dir: -1 });
    return req;
  },

  _find(char, target, isNew) {
    if (!this.requests.has(char) && (!char.has_path_target() || !isNew)) {
      this.requests.set(char, this._newRequest(char, target));
      let result = null;
      while (result === null) result = this.calc_node(char);
      if (target.dynamic) char.set_found_step(result);
      else char.set_found_path(result);
    }
    if (isNew) char.add_path_target(target);
  },

  _request(char, target, isNew) {
    if (!this.requests.has(char)) this.requests.set(char, this._newRequest(char, target));
    if (isNew) char.add_path_target(target);
  },

  update() {
    if (this.requests.size === 0) return;
    const chars = Array.from(this.requests.keys());
    let count = this.MAX_NODES_PER_FRAME;
    while (chars.length > 0 && count > 0) {
      const char = chars.shift();
      const dynamic = this.requests.get(char).target.dynamic;
      const result = this.calc_node(char);
      if (result !== null) {
        if (dynamic) char.set_found_step(result);
        else char.set_found_path(result);
      } else {
        chars.push(char);
      }
      count--;
    }
  },

  // Expand one node of the search. Returns null while still searching, the
  // list of move codes when the target is reached, or [] when there is no way.
  calc_node(char) {
    const req = this.requests.get(char);
    if (req.open.size === 0) {
      this.requests.delete(char);
      return [];
    }
    const t = req.target;
    let bestKey = null, best = null, bestDist = 0;
    for (const [key, node] of req.open) {
      const dist = (node.x - t.x) * (node.x - t.x) + (node.y - t.y) * (node.y - t.y);
      if (best === null || node.c < best.c || (node.c === best.c && dist < bestDist)) {
        bestKey = key; best = node; bestDist = dist;
      }
    }
    req.open.delete(bestKey);
    if (req.closed[best.x + best.y * req.w] !== 0) return null;   // already settled
    req.closed[best.x + best.y * req.w] = best.dir;
    let found = false, kx = 0, ky = 0;
    for (const [dx, dy, dir] of this.DIRS) {
      kx = best.x + dx;
      ky = best.y + dy;
      const inside = kx >= 0 && ky >= 0 && kx < req.w && ky < req.h;
      let passable = false, checked = false;
      if (Math.abs(kx - t.x) + Math.abs(ky - t.y) <= t.range) {
        if (t.pass) { passable = char.passable(best.x, best.y, dir * 2); checked = true; }
        else passable = true;
        if (passable && inside) {
          req.closed[kx + ky * req.w] = dir;
          found = true;
          break;
        }
      }
      if (inside && req.closed[kx + ky * req.w] === 0) {
        if (!checked) passable = char.passable(best.x, best.y, dir * 2);
        if (passable) {
          req.open.set(kx + ',' + ky + ',' + (best.c + 1), { x: kx, y: ky, c: best.c + 1, dir });
        }
      }
    }
    if (!found) return null;
    const result = [];
    let cx = kx, cy = ky, ox = 0, oy = 0;
    for (let guard = 0; guard < req.w * req.h + 4; guard++) {
      cx -= ox;
      cy -= oy;
      if (cx === req.sx && cy === req.sy) break;
      const dir = req.closed[cx + cy * req.w];
      if (dir <= 0) break;
      result.unshift(dir);
      ox = this.OFFSETS[dir][0];
      oy = this.OFFSETS[dir][1];
    }
    this.requests.delete(char);
    return result;
  },
};

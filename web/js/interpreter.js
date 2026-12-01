'use strict';
// Event interpreter: runs the lists of event commands made in the RPG Maker
// editor. The structure mirrors XP's own Interpreter so waits, messages and
// "wait for move's completion" behave the same frame for frame.
// The list of supported commands is mirrored in tools/convert.py.

// "Script" event commands contain Ruby. Only the handful of calls listed here
// are understood; anything else is reported in the console and skipped.
function runScript(src, where) {
  const code = src.split('\n').map(line => line.replace(/#.*$/, '')).join(' ').trim();
  if (!code) return true;
  const rest = code
    .replace(/PathFinder\.(find|request|dyn_find|dyn_request)\s*\(\s*(-?\d+)\s*,\s*\[\s*(-?\d+)\s*,\s*(-?\d+)\s*\]\s*(?:,\s*(\d+)\s*)?(?:,\s*(true|false)\s*)?\)/g,
      (m, fn, id, x, y, range, pass) => {
        PathFinder[fn](Number(id), [Number(x), Number(y)], range ? Number(range) : 0, pass === 'true');
        return '';
      })
    .replace(/\$game_switches\[(\d+)\]\s*=\s*(true|false)/g, (m, id, value) => {
      G.switches[Number(id)] = value === 'true';
      G.map.need_refresh = true;
      return '';
    })
    .replace(/\$game_variables\[(\d+)\]\s*(\+|-)?=\s*(-?\d+)/g, (m, id, op, value) => {
      const i = Number(id), v = Number(value), cur = G.variables[i] || 0;
      G.variables[i] = op === '+' ? cur + v : op === '-' ? cur - v : v;
      G.map.need_refresh = true;
      return '';
    })
    .replace(/(\$game_player|\$game_map\.events\[(\d+)\])\.clear_path_target/g, (m, who, id) => {
      const char = id ? G.map.events[Number(id)] : G.player;
      if (char) char.clear_path_target();
      return '';
    });
  if (rest.replace(/;/g, '').trim()) {
    warnOnce('script call not supported (' + where + '), skipped: ' + src.replace(/\s+/g, ' '));
  }
  return true;
}

class Interpreter {
  constructor(depth = 0, main = false) {
    if (depth > 100) throw new Error('Common event call has exceeded maximum limit.');
    this.depth = depth;
    this.main = main;
    this.list = null;
    this.index = 0;
    this.parameters = [];
    this.clear();
  }

  clear() {
    this.map_id = 0;
    this.event_id = 0;
    this.message_waiting = false;
    this.move_route_waiting = false;
    this.button_input_variable_id = 0;
    this.wait_count = 0;
    this.child_interpreter = null;
    this.branch = {};
  }

  setup(list, event_id) {
    this.clear();
    this.map_id = G.map.map_id;
    this.event_id = event_id;
    this.list = list;
    this.index = 0;
  }

  running() { return this.list !== null; }

  setup_starting_event() {
    if (G.map.need_refresh) G.map.refresh();
    if (G.temp.common_event_id > 0) {
      const ce = DATA.common_events[G.temp.common_event_id];
      G.temp.common_event_id = 0;
      if (ce) { this.setup(ce.list, 0); return; }
    }
    for (const event of G.map.eventList) {
      if (event.starting) {
        if (event.trigger < 3) {
          event.clear_starting();
          event.lock();
        }
        this.setup(event.list, event.id);
        return;
      }
    }
    for (const ce of DATA.common_events) {
      if (ce && ce.trigger === 1 && G.switches[ce.switch_id] === true) {
        this.setup(ce.list, 0);
        return;
      }
    }
  }

  update() {
    let guard = 0;
    for (;;) {
      // an event that loops without ever waiting would hang the page
      if (++guard > 20000) { warnOnce('an event is looping without a Wait command'); return; }
      if (G.map.map_id !== this.map_id) this.event_id = 0;
      if (this.child_interpreter) {
        this.child_interpreter.update();
        if (!this.child_interpreter.running()) this.child_interpreter = null;
        if (this.child_interpreter) return;
      }
      if (this.message_waiting) return;
      if (this.move_route_waiting) {
        if (G.player.move_route_forcing) return;
        for (const event of G.map.eventList) if (event.move_route_forcing) return;
        this.move_route_waiting = false;
      }
      if (this.button_input_variable_id > 0) { this.input_button(); return; }
      if (this.wait_count > 0) { this.wait_count--; return; }
      if (G.temp.menu_calling || G.temp.to_title) return;
      if (this.list === null) {
        if (this.main) this.setup_starting_event();
        if (this.list === null) return;
      }
      if (this.execute_command() === false) return;
      this.index++;
    }
  }

  input_button() {
    let n = 0;
    for (const btn of [2, 4, 6, 8, 11, 12, 13]) if (Input.trigger(btn)) n = btn;
    if (n > 0) {
      G.variables[this.button_input_variable_id] = n;
      G.map.need_refresh = true;
      this.button_input_variable_id = 0;
    }
  }

  setup_choices(parameters) {
    const T = G.temp;
    T.choice_max = parameters[0].length;
    for (const text of parameters[0]) T.message_text += text + '\n';
    T.choice_cancel_type = parameters[1];
    const indent = this.list[this.index].indent;
    T.choice_proc = n => { this.branch[indent] = n; };
  }

  execute_command() {
    if (this.index >= this.list.length - 1) {
      this.command_end();
      return true;
    }
    const command = this.list[this.index];
    this.parameters = command.parameters;
    const handler = this['command_' + command.code];
    if (handler) return handler.call(this);
    if (!Interpreter.PASSIVE.has(command.code)) {
      warnOnce('event command ' + command.code + ' is not supported by the web player and was skipped');
    }
    return true;
  }

  command_end() {
    this.list = null;
    if (this.main && this.event_id > 0) {
      const event = G.map.events[this.event_id];
      if (event) event.unlock();
    }
  }

  command_skip() {
    const indent = this.list[this.index].indent;
    for (;;) {
      const next = this.list[this.index + 1];
      if (!next || next.indent === indent) return true;
      this.index++;
    }
  }

  get_character(parameter) {
    if (parameter === -1) return G.player;
    return G.map.events[parameter === 0 ? this.event_id : parameter] || null;
  }

  // --- messages ------------------------------------------------------------
  command_101() {                                        // Show Text
    const T = G.temp;
    if (T.message_text !== null) return false;
    this.message_waiting = true;
    T.message_proc = () => { this.message_waiting = false; };
    T.message_text = this.list[this.index].parameters[0] + '\n';
    let line_count = 1;
    for (;;) {
      const next = this.list[this.index + 1];
      if (next && next.code === 401) {
        T.message_text += next.parameters[0] + '\n';
        line_count++;
      } else {
        if (next && next.code === 102 && next.parameters[0].length <= 4 - line_count) {
          this.index++;
          T.choice_start = line_count;
          this.setup_choices(this.list[this.index].parameters);
        }
        return true;
      }
      this.index++;
    }
  }

  command_102() {                                        // Show Choices
    const T = G.temp;
    if (T.message_text !== null) return false;
    this.message_waiting = true;
    T.message_proc = () => { this.message_waiting = false; };
    T.message_text = '';
    T.choice_start = 0;
    this.setup_choices(this.parameters);
    return true;
  }

  command_402() {                                        // When [choice]
    const indent = this.list[this.index].indent;
    if (this.branch[indent] === this.parameters[0]) {
      delete this.branch[indent];
      return true;
    }
    return this.command_skip();
  }

  command_403() {                                        // When Cancel
    const indent = this.list[this.index].indent;
    if (this.branch[indent] === 4) {
      delete this.branch[indent];
      return true;
    }
    return this.command_skip();
  }

  command_104() {                                        // Change Text Options
    if (G.temp.message_window_showing) return false;
    G.system.message_position = this.parameters[0];
    G.system.message_frame = this.parameters[1];
    return true;
  }

  command_105() {                                        // Button Input Processing
    this.button_input_variable_id = this.parameters[0];
    this.index++;
    return false;
  }

  command_106() {                                        // Wait
    this.wait_count = this.parameters[0] * 2;
    return true;
  }

  // --- flow control --------------------------------------------------------
  command_111() {                                        // Conditional Branch
    const p = this.parameters;
    let result = false;
    switch (p[0]) {
      case 0:
        result = (G.switches[p[1]] === true) === (p[2] === 0);
        break;
      case 1: {
        const value1 = G.variables[p[1]] || 0;
        const value2 = p[2] === 0 ? p[3] : (G.variables[p[3]] || 0);
        switch (p[4]) {
          case 0: result = value1 === value2; break;
          case 1: result = value1 >= value2; break;
          case 2: result = value1 <= value2; break;
          case 3: result = value1 > value2; break;
          case 4: result = value1 < value2; break;
          case 5: result = value1 !== value2; break;
        }
        break;
      }
      case 2:
        if (this.event_id > 0) {
          const on = G.selfSwitches[G.map.map_id + ',' + this.event_id + ',' + p[1]] === true;
          result = p[2] === 0 ? on : !on;
        }
        break;
      case 3:
        if (G.system.timer_working) {
          const sec = idiv(G.system.timer, FRAME_RATE);
          result = p[2] === 0 ? sec >= p[1] : sec <= p[1];
        }
        break;
      case 6: {
        const character = this.get_character(p[1]);
        if (character) result = character.direction === p[2];
        break;
      }
      case 11:
        result = Input.press(p[1]);
        break;
      default:
        warnOnce('a Conditional Branch tests something the web player has no data for ' +
                 '(actors, items, gold, enemies or a script); it was treated as false');
    }
    const indent = this.list[this.index].indent;
    if (result) {
      delete this.branch[indent];
      return true;
    }
    this.branch[indent] = false;
    return this.command_skip();
  }

  command_411() {                                        // Else
    const indent = this.list[this.index].indent;
    if (this.branch[indent] === false) {
      delete this.branch[indent];
      return true;
    }
    return this.command_skip();
  }

  command_112() { return true; }                         // Loop

  command_413() {                                        // Repeat Above
    const indent = this.list[this.index].indent;
    for (;;) {
      this.index--;
      if (this.index <= 0 || this.list[this.index].indent === indent) return true;
    }
  }

  command_113() {                                        // Break Loop
    const indent = this.list[this.index].indent;
    let i = this.index;
    for (;;) {
      i++;
      if (i >= this.list.length - 1) return true;
      if (this.list[i].code === 413 && this.list[i].indent < indent) {
        this.index = i;
        return true;
      }
    }
  }

  command_115() { this.command_end(); return true; }     // Exit Event Processing

  command_116() {                                        // Erase Event
    if (this.event_id > 0 && G.map.events[this.event_id]) G.map.events[this.event_id].erase();
    this.index++;
    return false;
  }

  command_117() {                                        // Call Common Event
    const ce = DATA.common_events[this.parameters[0]];
    if (ce) {
      this.child_interpreter = new Interpreter(this.depth + 1);
      this.child_interpreter.setup(ce.list, this.event_id);
    }
    return true;
  }

  command_118() { return true; }                         // Label

  command_119() {                                        // Jump to Label
    const name = this.parameters[0];
    for (let i = 0; i < this.list.length - 1; i++) {
      if (this.list[i].code === 118 && this.list[i].parameters[0] === name) {
        this.index = i;
        return true;
      }
    }
    return true;
  }

  // --- switches, variables, timer ------------------------------------------
  command_121() {                                        // Control Switches
    const p = this.parameters;
    for (let i = p[0]; i <= p[1]; i++) G.switches[i] = p[2] === 0;
    G.map.need_refresh = true;
    return true;
  }

  command_122() {                                        // Control Variables
    const p = this.parameters;
    let value = 0;
    switch (p[3]) {
      case 0: value = p[4]; break;
      case 1: value = G.variables[p[4]] || 0; break;
      case 2: value = p[4] + rand(p[5] - p[4] + 1); break;
      case 6: {
        const character = this.get_character(p[4]);
        if (character) {
          switch (p[5]) {
            case 0: value = character.x; break;
            case 1: value = character.y; break;
            case 2: value = character.direction; break;
            case 3: value = character.screen_x(); break;
            case 4: value = character.screen_y(); break;
          }
        }
        break;
      }
      case 7:
        if (p[4] === 0) value = G.map.map_id;
        else if (p[4] === 5) value = idiv(G.system.timer, FRAME_RATE);
        break;
      default:
        warnOnce('Control Variables reads something the web player has no data for ' +
                 '(items, actors or enemies); 0 was used');
    }
    for (let i = p[0]; i <= p[1]; i++) {
      let v = G.variables[i] || 0;
      switch (p[2]) {
        case 0: v = value; break;
        case 1: v += value; break;
        case 2: v -= value; break;
        case 3: v *= value; break;
        case 4: if (value !== 0) v = idiv(v, value); break;
        case 5: if (value !== 0) v = v - value * Math.floor(v / value); break;
      }
      G.variables[i] = clamp(v, -99999999, 99999999);
    }
    G.map.need_refresh = true;
    return true;
  }

  command_123() {                                        // Control Self Switch
    if (this.event_id > 0) {
      G.selfSwitches[G.map.map_id + ',' + this.event_id + ',' + this.parameters[0]] =
        this.parameters[1] === 0;
    }
    G.map.need_refresh = true;
    return true;
  }

  command_124() {                                        // Control Timer
    if (this.parameters[0] === 0) {
      G.system.timer = this.parameters[1] * FRAME_RATE;
      G.system.timer_working = true;
    } else {
      G.system.timer_working = false;
    }
    return true;
  }

  command_134() { G.system.save_disabled = this.parameters[0] === 0; return true; }
  command_135() { G.system.menu_disabled = this.parameters[0] === 0; return true; }

  // --- map, movement -------------------------------------------------------
  command_201() {                                        // Transfer Player
    const T = G.temp, p = this.parameters;
    if (T.player_transferring || T.message_window_showing || T.transition_processing) return false;
    T.player_transferring = true;
    if (p[0] === 0) {
      T.player_new_map_id = p[1];
      T.player_new_x = p[2];
      T.player_new_y = p[3];
    } else {
      T.player_new_map_id = G.variables[p[1]] || 0;
      T.player_new_x = G.variables[p[2]] || 0;
      T.player_new_y = G.variables[p[3]] || 0;
    }
    T.player_new_direction = p[4];
    this.index++;
    if (p[5] === 0) {
      Gfx.freeze();
      T.transition_processing = true;
      T.transition_name = '';
    }
    return false;
  }

  command_202() {                                        // Set Event Location
    const p = this.parameters;
    const character = this.get_character(p[0]);
    if (!character) return true;
    if (p[1] === 0) {
      character.moveto(p[2], p[3]);
    } else if (p[1] === 1) {
      character.moveto(G.variables[p[2]] || 0, G.variables[p[3]] || 0);
    } else {
      const old_x = character.x, old_y = character.y;
      const other = this.get_character(p[2]);
      if (other) {
        character.moveto(other.x, other.y);
        other.moveto(old_x, old_y);
      }
    }
    switch (p[4]) {
      case 8: character.turn_up(); break;
      case 6: character.turn_right(); break;
      case 2: character.turn_down(); break;
      case 4: character.turn_left(); break;
    }
    return true;
  }

  command_203() {                                        // Scroll Map
    if (G.map.scrolling()) return false;
    G.map.start_scroll(this.parameters[0], this.parameters[1], this.parameters[2]);
    return true;
  }

  command_208() { G.player.transparent = this.parameters[0] === 0; return true; }

  command_209() {                                        // Set Move Route
    const character = this.get_character(this.parameters[0]);
    if (character) character.force_move_route(this.parameters[1]);
    return true;
  }

  command_210() { this.move_route_waiting = true; return true; }   // Wait for Move's Completion

  // --- screen --------------------------------------------------------------
  command_221() {                                        // Prepare for Transition
    if (G.temp.message_window_showing) return false;
    Gfx.freeze();
    return true;
  }

  command_222() {                                        // Execute Transition
    if (G.temp.transition_processing) return false;
    G.temp.transition_processing = true;
    G.temp.transition_name = this.parameters[0] || '';
    this.index++;
    return false;
  }

  command_223() { G.screen.start_tone_change(this.parameters[0], this.parameters[1] * 2); return true; }
  command_224() { G.screen.start_flash(this.parameters[0], this.parameters[1] * 2); return true; }
  command_225() {
    G.screen.start_shake(this.parameters[0], this.parameters[1], this.parameters[2] * 2);
    return true;
  }

  _picture_xy() {
    const p = this.parameters;
    if (p[3] === 0) return [p[4], p[5]];
    return [G.variables[p[4]] || 0, G.variables[p[5]] || 0];
  }

  command_231() {                                        // Show Picture
    const p = this.parameters, picture = G.screen.pictures[p[0]];
    const [x, y] = this._picture_xy();
    if (picture) picture.show(p[1], p[2], x, y, p[6], p[7], p[8], p[9]);
    return true;
  }

  command_232() {                                        // Move Picture
    const p = this.parameters, picture = G.screen.pictures[p[0]];
    const [x, y] = this._picture_xy();
    if (picture) picture.move(p[1] * 2, p[2], x, y, p[6], p[7], p[8], p[9]);
    return true;
  }

  command_233() {                                        // Rotate Picture
    const picture = G.screen.pictures[this.parameters[0]];
    if (picture) picture.rotate(this.parameters[1]);
    return true;
  }

  command_235() {                                        // Erase Picture
    const picture = G.screen.pictures[this.parameters[0]];
    if (picture) picture.erase();
    return true;
  }

  // --- audio ---------------------------------------------------------------
  command_241() { G.system.bgm_play(this.parameters[0]); return true; }
  command_242() { G.system.bgm_fade(this.parameters[0]); return true; }
  command_245() { G.system.bgs_play(this.parameters[0]); return true; }
  command_246() { G.system.bgs_fade(this.parameters[0]); return true; }
  command_247() { G.system.bgm_memorize(); G.system.bgs_memorize(); return true; }
  command_248() { G.system.bgm_restore(); G.system.bgs_restore(); return true; }
  command_249() { G.system.me_play(this.parameters[0]); return true; }
  command_250() { G.system.se_play(this.parameters[0]); return true; }
  command_251() { Sound.stopSe(); return true; }

  // --- system --------------------------------------------------------------
  command_354() { G.temp.to_title = true; return false; }   // Return to Title Screen

  command_355() {                                        // Script
    let script = this.list[this.index].parameters[0] + '\n';
    for (;;) {
      const next = this.list[this.index + 1];
      if (!next || next.code !== 655) break;
      script += next.parameters[0] + '\n';
      this.index++;
    }
    return runScript(script, 'event command') !== false;
  }
}

// commands that need no action of their own (comments, branch ends, the
// continuation lines that the command before them already consumed)
Interpreter.PASSIVE = new Set([0, 108, 408, 401, 404, 412, 509, 655]);

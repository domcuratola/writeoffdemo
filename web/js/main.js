'use strict';
// Boot: load the images, wait for a click (browsers only allow sound after
// one), then run the game at RPG Maker's 40 logic frames per second.

(function () {
  const canvas = document.getElementById('screen');
  const overlay = document.getElementById('overlay');
  const playButton = document.getElementById('play');
  const barFill = document.getElementById('bar-fill');
  const errorBox = document.getElementById('error');

  document.title = DATA.title;
  document.getElementById('game-title').textContent = DATA.title;

  Gfx.init(canvas);
  Input.init(canvas);
  setupTouchControls();

  const STEP = 1000 / FRAME_RATE;
  let running = false;
  let last = 0;
  let acc = 0;

  function fail(err) {
    running = false;
    console.error(err);
    errorBox.textContent = 'The game stopped because of an error: ' + (err && err.message ? err.message : err);
    errorBox.hidden = false;
  }

  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    let dt = now - last;
    last = now;
    if (dt > 200) dt = STEP;                 // the tab was in the background
    acc += dt;
    try {
      let steps = 0;
      while (acc >= STEP && steps < 5) {
        SceneManager.step();
        acc -= STEP;
        steps++;
      }
      if (steps === 5) acc = 0;              // too slow to catch up: drop the backlog
      Sound.update(now);
      SceneManager.render();
    } catch (err) {
      fail(err);
    }
  }

  function start() {
    if (running) return;
    Sound.unlock();
    overlay.hidden = true;
    Input.enabled = true;
    running = true;
    last = performance.now();
    acc = 0;
    const splash = DATA.splash && DATA.splash.pictures.length ? DATA.splash : null;
    SceneManager.goto(splash ? new SceneSplash(splash) : new SceneTitle());
    requestAnimationFrame(frame);
  }

  Assets.preload(progress => {
    barFill.style.width = Math.round(progress * 100) + '%';
  }).then(() => {
    playButton.disabled = false;
    playButton.textContent = 'Play';
    playButton.focus();
  });

  playButton.addEventListener('click', start);

  document.addEventListener('visibilitychange', () => {
    Sound.setPaused(document.hidden);
    if (document.hidden) Input.releaseAll();
  });

  // On-screen controls for phones and tablets.
  function setupTouchControls() {
    const pad = document.getElementById('pad');
    const dpad = document.getElementById('dpad');
    const show = () => {
      if (!pad.hidden) return;
      pad.hidden = false;
      document.body.classList.add('touch');
      Gfx.resize();
    };
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) show();
    window.addEventListener('touchstart', show, { once: true, passive: true });

    let active = 0;
    const setDir = dir => {
      if (active === dir) return;
      if (active) Input.release_(active);
      active = dir;
      if (dir) Input.press_(dir);
      dpad.dataset.dir = dir || '';
    };
    const track = e => {
      const r = dpad.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      if (Math.hypot(dx, dy) < r.width * 0.12) { setDir(0); return; }
      setDir(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 6 : 4) : (dy > 0 ? 2 : 8));
    };
    dpad.addEventListener('pointerdown', e => {
      dpad.setPointerCapture(e.pointerId);
      track(e);
      e.preventDefault();
    });
    dpad.addEventListener('pointermove', e => {
      if (dpad.hasPointerCapture(e.pointerId)) track(e);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      dpad.addEventListener(type, () => setDir(0));
    }

    const bind = (id, button) => {
      const el = document.getElementById(id);
      el.addEventListener('pointerdown', e => {
        Input.press_(button);
        el.classList.add('down');
        e.preventDefault();
      });
      for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
        el.addEventListener(type, () => {
          Input.release_(button);
          el.classList.remove('down');
        });
      }
    };
    bind('btn-a', Input.C);
    bind('btn-b', Input.B);
  }
})();

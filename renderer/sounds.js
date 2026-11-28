// Tiny synthesized UI sounds. No audio files, so nothing to license.
// Sounds.enabled = all UI sounds, Sounds.typing = the keyboard ticks (off-able on their own).
// Every skin gets its own flavour (setTheme), and clicks are tuned to the size of the button you hit.
const Sounds = (() => {
  let ctx = null;
  let noiseBuf = null;
  let master = null;
  let tone = null;
  const api = { enabled: true, typing: true, volume: 0.8, typingVolume: 0.6 };

  // per-skin character. pitch scales every tone, wave replaces the plain UI blips,
  // cutoff is a lowpass on everything (low = warmer), slide bends clicks, echo adds a faint repeat
  const THEMES = {
    chrome:    { pitch: 1,    wave: 'square',   cutoff: 16000, slide: 1,    echo: 0,   key: 1 },
    aqua:      { pitch: 1.05, wave: 'sine',     cutoff: 14000, slide: 1.25, echo: 0,   key: 1.05 },
    bubblegum: { pitch: 1.22, wave: 'triangle', cutoff: 15000, slide: 1.45, echo: 0,   key: 1.15 },
    keylime:   { pitch: 1.12, wave: 'triangle', cutoff: 15000, slide: 1.1,  echo: 0,   key: 1.1 },
    graphite:  { pitch: 0.9,  wave: 'square',   cutoff: 6500,  slide: 1,    echo: 0,   key: 0.92 },
    midnight:  { pitch: 0.86, wave: 'sine',     cutoff: 9000,  slide: 1,    echo: 0.2, key: 0.95 },
    ember:     { pitch: 0.76, wave: 'sawtooth', cutoff: 3600,  slide: 0.9,  echo: 0,   key: 0.8 },
    abyss:     { pitch: 0.8,  wave: 'sine',     cutoff: 5000,  slide: 0.72, echo: 0.3, key: 0.85 }, // sonar bloops
    sentry:    { pitch: 1.15, wave: 'square',   cutoff: 16000, slide: 1,    echo: 0,   key: 1.25, chip: true }
  };
  let th = THEMES.chrome;
  api.setTheme = (name) => {
    th = THEMES[name] || THEMES.chrome;
    if (tone) tone.frequency.setTargetAtTime(th.cutoff, ctx.currentTime, 0.02);
  };

  const ac = () => {
    if (!ctx) {
      ctx = new AudioContext();
      // one master gain + one tone filter, so stacking blips can't get loud and skins can colour everything
      master = ctx.createGain();
      master.gain.value = api.volume * api.volume * 1.4;
      tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = th.cutoff;
      master.connect(tone).connect(ctx.destination);
    }
    return ctx;
  };

  // one second of white noise, reused for every tick instead of rebuilding it per keypress
  const noiseSrc = () => {
    const c = ac();
    if (!noiseBuf) {
      noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const s = c.createBufferSource();
    s.buffer = noiseBuf;
    return s;
  };

  function voice(type, f, to, dur, gain, delay) {
    const c = ac();
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (to) {
      // chip skins step the pitch instead of gliding, like an old sound chip
      if (th.chip) { o.frequency.setValueAtTime((f + to) / 2, t + dur * 0.35); o.frequency.setValueAtTime(to, t + dur * 0.7); }
      else o.frequency.exponentialRampToValueAtTime(to, t + dur);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004); // tiny attack, no pop at the start
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  // type 'ui' = use the skin's wave
  function blip(freq, dur, type = 'sine', gain = 0.08, slideTo = null, delay = 0) {
    if (!api.enabled) return;
    const w = type === 'ui' ? th.wave : (th.chip && type !== 'sine' ? 'square' : type);
    // saw/square are a lot louder than sine at the same gain, so tame them
    const g = gain * (w === 'sawtooth' ? 0.55 : w === 'square' ? 0.7 : 1);
    const f = freq * th.pitch;
    const to = slideTo ? slideTo * th.pitch : null;
    voice(w, f, to, dur, g, delay);
    if (th.echo) voice(w, f, to, dur * 1.4, g * th.echo, delay + 0.09);
  }

  // band-passed noise burst. low freq = thock, high freq = tick
  function burst(dur, gain, freq, q = 1.2, delay = 0) {
    if (!api.enabled) return;
    const c = ac();
    const t = c.currentTime + delay;
    const src = noiseSrc();
    const f = c.createBiquadFilter();
    const g = c.createGain();
    f.type = 'bandpass';
    f.frequency.value = freq * th.key;
    f.Q.value = q;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(master);
    src.start(t, Math.random() * 0.9); // random offset so no two ticks are identical
    src.stop(t + dur + 0.01);
  }

  // noise swept through a filter: the "swish" for clearing things
  function sweep(dur, gain, from, to) {
    if (!api.enabled) return;
    const c = ac();
    const t = c.currentTime;
    const src = noiseSrc();
    const f = c.createBiquadFilter();
    const g = c.createGain();
    f.type = 'bandpass';
    f.Q.value = 2;
    f.frequency.setValueAtTime(from * th.key, t);
    f.frequency.exponentialRampToValueAtTime(to * th.key, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  const jitter = (n, pct) => n * (1 + (Math.random() * 2 - 1) * pct);

  // remember what got pressed so click() can size itself to it. capture phase runs
  // before the button's own handler calls Sounds.click()
  let pressed = null;
  const PRESSABLE = 'button, [role="tab"], [role="switch"], .lib-item, .chip, .swatch, input[type="range"]';
  document.addEventListener('pointerdown', (e) => { pressed = e.target.closest?.(PRESSABLE) || null; }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') pressed = document.activeElement; }, true);

  api.sizeFreq = (size) => Math.min(2900, Math.max(760, 2500 * Math.pow(24 / size, 0.62)));

  // bigger button = lower click with a bit of body, small gems = high and light
  api.click = () => {
    let size = 46;
    if (pressed && pressed.isConnected) {
      const r = pressed.getBoundingClientRect();
      if (r.width && r.height) size = Math.sqrt(r.width * r.height);
    }
    const f = api.sizeFreq(size);
    blip(f, 0.035, 'ui', 0.045, th.slide === 1 ? null : f * th.slide);
    if (size > 40) blip(f / 3.2, 0.05, 'triangle', Math.min(0.06, (size - 40) / 600)); // the thunk under big ones
  };

  api.tick = () => blip(1900, 0.03, 'ui', 0.06, th.slide === 1 ? null : 1900 * th.slide); // library pick up
  api.clack = () => { burst(0.05, 0.08, 1400, 0.8); blip(320, 0.08, 'triangle', 0.1); };    // library drop
  api.whoosh = () => blip(500, 0.18, 'sine', 0.05, 1600);                                   // language switch
  api.error = () => blip(220, 0.18, 'square', 0.04, 150);
  api.success = () => {
    const w = th.chip ? 'square' : 'sine';
    blip(880, 0.07, w, 0.06); blip(1320, 0.09, w, 0.06, null, 0.07);
  };

  // typing: soft plastic ticks, deeper for Enter/Space, a little higher for Backspace.
  // throttled, because nobody needs a sound for every key in a held-down repeat
  let lastKey = 0;
  api.key = (kind = 'char') => {
    if (!api.typing) return;
    const now = performance.now();
    if (now - lastKey < 28) return;
    lastKey = now;
    const tv = api.typingVolume * 1.6;
    if (!tv) return;
    if (th.chip) { // Sentry types like a movie terminal: tiny square beeps
      const f = kind === 'enter' ? 520 : kind === 'back' ? 1600 : jitter(1150, 0.12);
      blip(f, kind === 'enter' ? 0.04 : 0.018, 'square', 0.03 * tv);
      return;
    }
    if (kind === 'enter') { burst(0.045, 0.04 * tv, jitter(700, 0.08), 1.4); blip(jitter(140, 0.05), 0.05, 'sine', 0.02 * tv); }
    else if (kind === 'space') burst(0.035, 0.065 * tv, jitter(1100, 0.1), 1.2);
    else if (kind === 'back') burst(0.025, 0.045 * tv, jitter(3200, 0.1), 1.6);
    else burst(0.022, 0.06 * tv, jitter(2400, 0.18), 1.5);
  };

  api.tab = () => blip(jitter(2600, 0.02), 0.06, 'sine', 0.035, 2200 * th.slide);           // glassy tink
  api.save = () => {
    const w = th.chip ? 'square' : 'sine';
    blip(1046, 0.08, w, 0.05); blip(1568, 0.12, w, 0.045, null, 0.06);
  };
  api.run = () => blip(330, 0.14, 'triangle', 0.045, 660);                                   // little spin-up
  api.stop = () => blip(520, 0.2, 'triangle', 0.05, 130);                                    // power-down
  api.swish = () => sweep(0.22, 0.09, 600, 5000);                                            // console clear
  api.pop = () => { blip(260, 0.09, 'sine', 0.06, 620 * th.slide); burst(0.03, 0.02, 3000, 1); }; // dialog opens
  api.unpop = () => blip(620, 0.08, 'sine', 0.045, 240);                                     // dialog closes
  api.live = () => { blip(110, 0.35, 'sawtooth', 0.03, 90); blip(220, 0.3, 'square', 0.015, 180, 0.03); }; // slightly ominous
  api.learning = () => blip(400, 0.25, 'sine', 0.05, 1200);                                  // back to the safe side
  api.bubble = () => blip(jitter(700, 0.06), 0.07, 'sine', 0.045, 1100 * th.slide);         // orb press

  // 0..1 from the settings window. Squared, because ears are logarithmic and sliders aren't
  api.setVolume = (v) => {
    api.volume = Math.max(0, Math.min(1, v));
    if (master) master.gain.setTargetAtTime(api.volume * api.volume * 1.4, ctx.currentTime, 0.02);
  };
  return api;
})();

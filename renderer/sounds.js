// Tiny synthesized UI sounds. No audio files, so nothing to license.
// Sounds.enabled = all UI sounds, Sounds.typing = the keyboard ticks (off-able on their own).
const Sounds = (() => {
  let ctx = null;
  let noiseBuf = null;
  let master = null;
  const api = { enabled: true, typing: true, volume: 0.8, typingVolume: 0.6 };

  const ac = () => {
    if (!ctx) {
      ctx = new AudioContext();
      // everything goes through one gain so the whole app can't get loud by stacking blips
      master = ctx.createGain();
      master.gain.value = api.volume * api.volume * 1.4;
      master.connect(ctx.destination);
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

  function blip(freq, dur, type = 'sine', gain = 0.08, slideTo = null, delay = 0) {
    if (!api.enabled) return;
    const c = ac();
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004); // tiny attack, no clicks at the start
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + dur + 0.02);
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
    f.frequency.value = freq;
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
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  const jitter = (n, pct) => n * (1 + (Math.random() * 2 - 1) * pct);

  // 0..1 from the settings window. Squared, because ears are logarithmic and sliders aren't
  api.setVolume = (v) => {
    api.volume = Math.max(0, Math.min(1, v));
    if (master) master.gain.setTargetAtTime(api.volume * api.volume * 1.4, ctx.currentTime, 0.02);
  };

  // the originals
  api.click = () => blip(1400, 0.035, 'square', 0.03);
  api.tick = () => blip(1900, 0.03, 'sine', 0.07);                                // library pick up
  api.clack = () => { burst(0.05, 0.08, 1400, 0.8); blip(320, 0.08, 'triangle', 0.1); }; // library drop
  api.whoosh = () => blip(500, 0.18, 'sine', 0.05, 1600);                          // language switch
  api.error = () => blip(220, 0.18, 'square', 0.04, 150);
  api.success = () => { blip(880, 0.07, 'sine', 0.06); blip(1320, 0.09, 'sine', 0.06, null, 0.07); };

  // typing: soft plastic ticks, a bit deeper for Enter/Space, a little higher for Backspace.
  // throttled, because nobody needs a sound for every key in a held-down repeat
  let lastKey = 0;
  api.key = (kind = 'char') => {
    if (!api.typing) return;
    const now = performance.now();
    if (now - lastKey < 28) return;
    lastKey = now;
    const tv = api.typingVolume * 1.6;
    if (!tv) return;
    if (kind === 'enter') { burst(0.045, 0.04 * tv, jitter(700, 0.08), 1.4); blip(jitter(140, 0.05), 0.05, 'sine', 0.02 * tv); }
    else if (kind === 'space') burst(0.035, 0.065 * tv, jitter(1100, 0.1), 1.2);
    else if (kind === 'back') burst(0.025, 0.045 * tv, jitter(3200, 0.1), 1.6);
    else burst(0.022, 0.06 * tv, jitter(2400, 0.18), 1.5);
  };

  // the new stuff
  api.tab = () => blip(jitter(2600, 0.02), 0.06, 'sine', 0.035, 2200);              // glassy tink
  api.save = () => { blip(1046, 0.08, 'sine', 0.05); blip(1568, 0.12, 'sine', 0.045, null, 0.06); };
  api.run = () => blip(330, 0.14, 'triangle', 0.045, 660);                         // little spin-up
  api.stop = () => blip(520, 0.2, 'triangle', 0.05, 130);                          // power-down
  api.swish = () => sweep(0.22, 0.09, 600, 5000);                                  // console clear
  api.pop = () => { blip(260, 0.09, 'sine', 0.06, 620); burst(0.03, 0.02, 3000, 1); }; // dialog opens
  api.unpop = () => blip(620, 0.08, 'sine', 0.045, 240);                           // dialog closes
  api.live = () => { blip(110, 0.35, 'sawtooth', 0.03, 90); blip(220, 0.3, 'square', 0.015, 180, 0.03); }; // live = slightly ominous
  api.learning = () => blip(400, 0.25, 'sine', 0.05, 1200);                        // back to the safe side
  api.bubble = () => blip(jitter(700, 0.06), 0.07, 'sine', 0.045, 1100);           // orb press
  return api;
})();

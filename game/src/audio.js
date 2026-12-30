// audio.js — every sound is synthesised with WebAudio; the game ships
// no audio files and makes no network requests.
//
// Granite on pebble is mostly filtered noise: a low rumble while a stone
// slides (louder and brighter with speed), a hard "clack" with a short
// ringing body when stones meet, and the rhythmic swish of brooms. A
// small crowd bed swells on a big takeout or a scored end. Everything is
// created lazily on the first user gesture, as browsers require, and a
// single mute switch (M) silences the lot.

export class SoundBoard {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.slideGain = null;
    this.sweepGain = null;
  }

  /** Create the context on first gesture; safe to call repeatedly. */
  wake() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(ctx.destination);

    // Shared noise buffer: two seconds of white noise, reused everywhere.
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    // Sliding rumble: looped noise through a low-pass, gain follows speed.
    this.slideGain = this.loopNoise(420, 'lowpass');
    // Broom swish: band-passed noise, gain follows sweeping effort.
    this.sweepGain = this.loopNoise(2400, 'bandpass');
  }

  loopNoise(freq, type) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type; filter.frequency.value = freq; filter.Q.value = 0.7;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(this.master);
    src.start();
    return gain;
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.9;
  }

  /** Called every frame with the fastest stone's speed and sweep effort. */
  setSlide(speed, sweeping) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.slideGain.gain.setTargetAtTime(Math.min(0.16, speed * 0.022), t, 0.08);
    this.sweepGain.gain.setTargetAtTime(sweeping * 0.07, t, 0.05);
  }

  burst(freq, type, dur, vol, sweepTo = null) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const filter = ctx.createBiquadFilter();
    filter.type = type; filter.frequency.setValueAtTime(freq, t);
    if (sweepTo) filter.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t, Math.random() * 1.2, dur + 0.05);
  }

  tone(freq, dur, vol, type = 'sine', when = 0, glideTo = null) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    osc.type = type; osc.frequency.setValueAtTime(freq, t);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(this.master);
    osc.start(t); osc.stop(t + dur + 0.05);
  }

  /** Granite meeting granite: crack, ring, and a spray of ice hiss. */
  clack(impact) {
    const v = Math.min(0.5, 0.08 + impact * 0.09);
    this.burst(3200, 'highpass', 0.07, v);
    this.tone(1180 + Math.random() * 500, 0.22, v * 0.5, 'triangle');
    this.tone(2360 + Math.random() * 700, 0.12, v * 0.22, 'sine');
    this.burst(5200, 'bandpass', 0.16, v * 0.35, 1800);
  }

  release() { this.burst(900, 'lowpass', 0.25, 0.12, 300); }
  click() { this.tone(660, 0.06, 0.08, 'triangle'); }
  hog() { this.tone(196, 0.35, 0.14, 'square'); this.tone(185, 0.35, 0.1, 'square', 0.02); }

  /** Crowd swell: broad noise that rises and falls like a held breath. */
  cheer(big = false) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass'; filter.frequency.value = 900; filter.Q.value = 0.4;
    const gain = ctx.createGain();
    const peak = big ? 0.22 : 0.11;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + (big ? 2.4 : 1.4));
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t); src.stop(t + 2.6);
  }

  /** A little two-note chime when points go on the board. */
  score(points) {
    const base = 523.25;
    for (let i = 0; i < Math.min(4, points); i++) {
      this.tone(base * Math.pow(1.335, i), 0.5, 0.1, 'triangle', i * 0.13);
    }
    this.cheer(points >= 3);
  }

  win() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
      this.tone(f, 0.8, 0.12, 'triangle', i * 0.16));
    this.cheer(true);
  }
}

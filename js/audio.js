// Sonification with the Web Audio API. Every rhythm is a continuous "voice" whose
// loudness, brightness or pitch follows one data value. Earthquakes are struck bells.
// All pitches sit in D major pentatonic so the layers never clash.

import { RHYTHMS, D2 } from './resonance.js';

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };

function noiseBuffer(ctx, seconds, color = 'white') {
  const len = ctx.sampleRate * seconds;
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (color === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
  }
  return buf;
}

function reverbImpulse(ctx, seconds = 4) {
  const len = ctx.sampleRate * seconds;
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  }
  return buf;
}

export class Sonifier {
  constructor() {
    this.ctx = null;
    this.running = false;
    this.volume = 0.7;
  }

  async start() {
    if (!this.ctx) this.build();
    await this.ctx.resume();
    this.running = true;
    this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.5);
  }

  stop() {
    if (!this.ctx) return;
    this.running = false;
    this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.3);
    setTimeout(() => { if (!this.running) this.ctx.suspend(); }, 1200);
  }

  setVolume(v) {
    this.volume = v;
    if (this.ctx && this.running) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.1);
  }

  build() {
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    comp.connect(ctx.destination);
    // A second output that a recorder can listen to (used by "Record clip").
    this.tap = ctx.createMediaStreamDestination();
    comp.connect(this.tap);
    // `duck` briefly silences everything when switching between live and time-lapse.
    this.duck = ctx.createGain();
    this.duck.connect(comp);
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(this.duck);

    // Shared reverb gives everything one acoustic "room". Voices feed `reverbIn`;
    // the reverb itself can be swapped out to cut off an old echo tail.
    this.impulse = reverbImpulse(ctx);
    this.reverbIn = ctx.createGain();
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.45;
    this.wet.connect(this.master);
    this.newReverb();

    const voiceOut = (sendAmt = 0.5) => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(this.master);
      const send = ctx.createGain();
      send.gain.value = sendAmt;
      g.connect(send).connect(this.reverbIn);
      return g;
    };
    const osc = (type, freq, dest, detune = 0) => {
      const o = ctx.createOscillator();
      o.type = type; o.frequency.value = freq; o.detune.value = detune;
      o.connect(dest); o.start();
      return o;
    };
    const white = noiseBuffer(ctx, 4, 'white');
    const brown = noiseBuffer(ctx, 6, 'brown');
    const loop = (buf, dest) => {
      const s = ctx.createBufferSource();
      s.buffer = buf; s.loop = true; s.connect(dest); s.start();
      return s;
    };

    // --- Sun: a bright open chord by day, a low drone by night.
    this.dayGain = voiceOut(0.6);
    this.dayFilter = ctx.createBiquadFilter();
    this.dayFilter.type = 'lowpass';
    this.dayFilter.frequency.value = 800;
    this.dayFilter.connect(this.dayGain);
    [293.66, 440, 587.33, 739.99].forEach((f, i) => osc(i % 2 ? 'triangle' : 'sine', f, this.dayFilter, i * 3 - 4));

    this.nightGain = voiceOut(0.7);
    const nightFilter = ctx.createBiquadFilter();
    nightFilter.type = 'lowpass';
    nightFilter.frequency.value = 420;
    nightFilter.connect(this.nightGain);
    [73.42, 110, 146.83, 164.81].forEach((f, i) => osc('sawtooth', f, nightFilter, i * 4 - 6));

    // --- Wind: filtered air whose pitch rises with speed, panned with direction.
    this.windGain = voiceOut(0.3);
    this.windPan = ctx.createStereoPanner();
    this.windPan.connect(this.windGain);
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.Q.value = 1.2;
    this.windFilter.frequency.value = 400;
    this.windFilter.connect(this.windPan);
    loop(white, this.windFilter);
    // Gusts: slow random wobble on the filter
    const gustLfo = ctx.createOscillator();
    gustLfo.frequency.value = 0.13;
    this.gustDepth = ctx.createGain();
    this.gustDepth.gain.value = 0;
    gustLfo.connect(this.gustDepth).connect(this.windFilter.frequency);
    gustLfo.start();

    // --- Tide: a deep ocean wash that swells as the water rises.
    this.tideGain = voiceOut(0.4);
    this.tideFilter = ctx.createBiquadFilter();
    this.tideFilter.type = 'lowpass';
    this.tideFilter.frequency.value = 300;
    this.tideFilter.connect(this.tideGain);
    loop(brown, this.tideFilter);
    this.tideSub = ctx.createGain();
    this.tideSub.gain.value = 0;
    this.tideSub.connect(this.tideGain);
    this.tideSubOsc = osc('sine', 55, this.tideSub);

    // --- Swell: waves arriving on the shore at their true pace. A sawtooth turned
    // upside down jumps up and then falls away slowly, like a wave breaking and
    // drawing back. Its rate is 1 / swell period, so an 11-second swell surges
    // every 11 seconds.
    this.swellGain = voiceOut(0.5);
    const swellAmp = ctx.createGain();
    swellAmp.gain.value = 0.35;
    swellAmp.connect(this.swellGain);
    this.swellFilter = ctx.createBiquadFilter();
    this.swellFilter.type = 'bandpass';
    this.swellFilter.Q.value = 0.6;
    this.swellFilter.frequency.value = 700;
    this.swellFilter.connect(swellAmp);
    loop(white, this.swellFilter);
    this.swellLfo = ctx.createOscillator();
    this.swellLfo.type = 'sawtooth';
    this.swellLfo.frequency.value = 0.1;
    const swellShape = ctx.createGain();
    swellShape.gain.value = -0.35;
    const swellSoft = ctx.createBiquadFilter();
    swellSoft.type = 'lowpass';
    swellSoft.frequency.value = 1.5;
    this.swellLfo.connect(swellShape).connect(swellSoft).connect(swellAmp.gain);
    this.swellLfo.start();

    // --- Solar wind: a thin, high stream of air. Faster wind = higher pitch,
    // denser wind = louder. It drifts slowly from one ear to the other.
    this.solarGain = voiceOut(0.6);
    const solarPan = ctx.createStereoPanner();
    solarPan.connect(this.solarGain);
    this.solarFilter = ctx.createBiquadFilter();
    this.solarFilter.type = 'bandpass';
    this.solarFilter.Q.value = 7;
    this.solarFilter.frequency.value = 3000;
    this.solarFilter.connect(solarPan);
    loop(white, this.solarFilter);
    const drift = ctx.createOscillator();
    drift.frequency.value = 0.04;
    const driftDepth = ctx.createGain();
    driftDepth.gain.value = 0.6;
    drift.connect(driftDepth).connect(solarPan.pan);
    drift.start();
    this.brown = brown;

    // --- Moon: a high glassy shimmer, louder the fuller and higher the moon.
    this.moonGain = voiceOut(0.9);
    const moonTrem = ctx.createGain();
    moonTrem.gain.value = 0.7;
    moonTrem.connect(this.moonGain);
    [1174.66, 1760, 2349.32].forEach((f, i) => osc('sine', f, moonTrem, i * 5));
    const tremLfo = ctx.createOscillator();
    tremLfo.frequency.value = 0.25;
    const tremDepth = ctx.createGain();
    tremDepth.gain.value = 0.3;
    tremLfo.connect(tremDepth).connect(moonTrem.gain);
    tremLfo.start();

    // --- Aurora (Kp): wavering, chorused tones that appear in geomagnetic storms.
    this.auroraGain = voiceOut(0.9);
    const auroraFilter = ctx.createBiquadFilter();
    auroraFilter.type = 'bandpass';
    auroraFilter.Q.value = 4;
    auroraFilter.frequency.value = 900;
    auroraFilter.connect(this.auroraGain);
    [493.88, 659.25, 987.77].forEach((f) => {
      const o = osc('sawtooth', f, auroraFilter);
      const vib = ctx.createOscillator();
      vib.frequency.value = 0.15 + Math.random() * 0.3;
      const vd = ctx.createGain();
      vd.gain.value = 18;
      vib.connect(vd).connect(o.detune);
      vib.start();
    });
    const sweep = ctx.createOscillator();
    sweep.frequency.value = 0.05;
    const sweepDepth = ctx.createGain();
    sweepDepth.gain.value = 500;
    sweep.connect(sweepDepth).connect(auroraFilter.frequency);
    sweep.start();

    // --- Resonance: one note of the harmonic series per rhythm. Each note is a pair
    // of oscillators; while the twin is slightly out of tune the pair "beats"
    // (a slow wobble). When rhythms line up the twin slides into tune and the
    // notes ring together as one pure chord.
    this.resoGain = voiceOut(1.1);
    this.resoPartials = {};
    Object.entries(RHYTHMS).forEach(([r, def], i) => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(this.resoGain);
      const f = D2 * def.partial;
      osc('sine', f, g);
      const twin = osc('sine', f, g);
      this.resoPartials[r] = { g, twin, sign: i % 2 ? 1 : -1, partial: def.partial };
    });

    // Quake bells feed this bus
    this.quakeBus = voiceOut(0.8);
    this.quakeBus.gain.value = 1;
    this.newBellBus();
    this.lastBell = 0;
  }

  newReverb() {
    if (this.reverb) { this.reverbIn.disconnect(this.reverb); this.reverb.disconnect(); }
    this.reverb = this.ctx.createConvolver();
    this.reverb.buffer = this.impulse;
    this.reverbIn.connect(this.reverb).connect(this.wet);
  }

  newBellBus() {
    this.bellBus = this.ctx.createGain();
    this.bellBus.connect(this.quakeBus);
  }

  // Clean switch between modes (live, time-lapse, paused): fade out, stop ringing
  // bells, clear the echo tail, jump every voice to the new moment, fade back in.
  transition() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const FADE = 0.25;
    this.duck.gain.cancelScheduledValues(now);
    this.duck.gain.setValueAtTime(this.duck.gain.value, now);
    this.duck.gain.linearRampToValueAtTime(0, now + FADE);
    this.duck.gain.setTargetAtTime(1, now + FADE + 0.05, 0.3);
    this.snapUntil = now + FADE + 0.05;
    clearTimeout(this.cutTimer);
    this.cutTimer = setTimeout(() => {
      this.bellBus.disconnect();
      this.newBellBus();
      this.newReverb();
    }, FADE * 1000);
  }

  // Called a few times per second with the current values at the listening point.
  update(s) {
    if (!this.ctx || !this.running) return;
    const now = this.ctx.currentTime;
    // Glide time: slow in live mode, quicker in fast time-lapse so the sound
    // doesn't lag hours behind the picture; near-instant while switching modes.
    let tc = s.speed >= 10800 ? 0.12 : s.speed >= 3600 ? 0.2 : 0.4;
    if (this.snapUntil && now < this.snapUntil) tc = 0.03;
    const on = (id) => s.sound[id];

    // Sun: day ↔ night crossfade through twilight (-12° to +8°)
    const day = smooth(-12, 8, s.sunAlt);
    const dn = on('daynight') ? 1 : 0;
    this.dayGain.gain.setTargetAtTime(0.06 * day * dn, now, tc);
    this.nightGain.gain.setTargetAtTime(0.035 * (1 - day) * dn, now, tc);
    this.dayFilter.frequency.setTargetAtTime(400 + 3200 * clamp(Math.sin((Math.max(0, s.sunAlt) * Math.PI) / 180)), now, tc);

    // Wind
    const ws = s.windSpeed ?? 0;
    const windLevel = Math.pow(clamp(ws / 18), 0.8);
    this.windGain.gain.setTargetAtTime(on('wind') ? 0.02 + 0.22 * windLevel : 0, now, tc);
    this.windFilter.frequency.setTargetAtTime(180 + ws * 55, now, tc);
    this.gustDepth.gain.setTargetAtTime(40 + (s.gust ?? ws) * 25, now, tc);
    if (s.windDir != null) {
      const u = -Math.sin((s.windDir * Math.PI) / 180); // + when blowing toward the east
      this.windPan.pan.setTargetAtTime(clamp(u * 0.7, -1, 1), now, tc);
    }

    // Tide (0 = low water, 1 = high water)
    if (s.tideNorm != null && on('tides')) {
      this.tideGain.gain.setTargetAtTime(0.08 + 0.32 * s.tideNorm, now, tc);
      this.tideFilter.frequency.setTargetAtTime(160 + 900 * s.tideNorm, now, tc);
      this.tideSub.gain.setTargetAtTime(0.15 * s.tideNorm, now, tc);
      this.tideSubOsc.frequency.setTargetAtTime(s.tideRising ? 55 : 49, now, 2);
    } else this.tideGain.gain.setTargetAtTime(0, now, tc);

    // Swell: level follows wave height, surge rate follows the real period
    if (s.swellH != null && s.swellP && on('swell')) {
      const lvl = Math.pow(clamp(s.swellH / 3), 0.7);
      this.swellGain.gain.setTargetAtTime(0.03 + 0.3 * lvl, now, tc);
      this.swellLfo.frequency.setTargetAtTime(1 / clamp(s.swellP, 3, 25), now, 1);
      this.swellFilter.frequency.setTargetAtTime(900 - 28 * clamp(s.swellP, 3, 20), now, 1);
    } else this.swellGain.gain.setTargetAtTime(0, now, tc);

    // Solar wind: 300 km/s is slow, 700+ is a fast stream
    if (s.solar && on('solarwind')) {
      const sp = clamp((s.solar.speed - 280) / 520);
      const dens = clamp((s.solar.density ?? 5) / 20);
      this.solarGain.gain.setTargetAtTime(0.015 + 0.05 * sp + 0.05 * dens, now, tc);
      this.solarFilter.frequency.setTargetAtTime(1800 + 5200 * sp, now, tc);
    } else this.solarGain.gain.setTargetAtTime(0, now, tc);

    // Moon
    const moonUp = smooth(-4, 10, s.moonAlt);
    this.moonGain.gain.setTargetAtTime(on('moon') ? 0.012 * (0.15 + s.moonFraction) * (0.25 + 0.75 * moonUp) : 0, now, tc);

    // Resonance chord
    const reso = s.reso;
    if (reso && on('resonance')) {
      this.resoGain.gain.setTargetAtTime(0.9 + 0.6 * reso.R, now, tc);
      const out = Math.pow(1 - reso.R, 1.5) * 30; // cents out of tune
      for (const [r, v] of Object.entries(this.resoPartials)) {
        const p = s.sound[RHYTHMS[r].layer] ? (reso.p[r] ?? 0) : 0;
        v.g.gain.setTargetAtTime((0.045 * Math.pow(p, 1.3) * (0.45 + 0.55 * reso.R)) / Math.sqrt(v.partial / 2), now, tc);
        v.twin.detune.setTargetAtTime(v.sign * out, now, tc);
      }
    } else this.resoGain.gain.setTargetAtTime(0, now, tc);

    // Aurora: silent below Kp 3, full by Kp 7
    const k = s.kp == null ? 0 : smooth(2.5, 7, s.kp);
    this.auroraGain.gain.setTargetAtTime(on('aurora') ? 0.02 * k : 0, now, tc);
  }

  // Strike a bell for an earthquake. Bigger quakes ring lower, longer and louder.
  quake(mag, lon) {
    if (!this.ctx || !this.running) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (this.snapUntil && now < this.snapUntil) return;
    // In fast time-lapse quakes can arrive many per second; keep small ones spaced out.
    if (mag < 5 && now - this.lastBell < 0.2) return;
    this.lastBell = now;
    const m = clamp((mag - 2.5) / 5);
    const scale = [880, 739.99, 587.33, 493.88, 440, 369.99, 293.66, 246.94, 220, 146.83, 110, 73.42];
    const base = scale[Math.round(m * (scale.length - 1))];
    const dur = 1.5 + m * 6;
    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(lon / 180, -1, 1) * 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.05 + 0.25 * m, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    g.connect(pan).connect(this.bellBus);
    [1, 2.76, 5.4, 8.93].forEach((ratio, i) => {
      const o = ctx.createOscillator();
      o.frequency.value = base * ratio;
      const pg = ctx.createGain();
      pg.gain.value = 1 / (i * 1.8 + 1);
      o.connect(pg).connect(g);
      o.start(now);
      o.stop(now + dur + 0.1);
    });
  }

  // A low rumble when the waves from a large, distant quake reach the listening
  // point. `strength` 0–1 already accounts for magnitude and distance.
  rumble(strength) {
    if (!this.ctx || !this.running || strength <= 0.02) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (this.snapUntil && now < this.snapUntil) return;
    const dur = 3 + 5 * strength;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.25 + 0.9 * strength, now + 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    g.connect(this.bellBus);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 90;
    lp.connect(g);
    const n = ctx.createBufferSource();
    n.buffer = this.brown; n.loop = true;
    n.connect(lp); n.start(now); n.stop(now + dur + 0.1);
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(48, now);
    o.frequency.exponentialRampToValueAtTime(30, now + dur);
    const og = ctx.createGain();
    og.gain.value = 0.5;
    o.connect(og).connect(g);
    o.start(now); o.stop(now + dur + 0.1);
  }
}

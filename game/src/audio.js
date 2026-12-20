// Synthesised sound: engine, wind and cockpit cues from WebAudio
// oscillators and filtered noise. No audio files, nothing to download,
// and the whole graph starts on the first user gesture.

export class FlightAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineNodes = null;
  }

  ensure() {
    if (this.ctx || typeof window === 'undefined' || !window.AudioContext) return;
    const ctx = new window.AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    this.master.connect(ctx.destination);

    // Engine: two detuned saws through a low-pass, pitch follows throttle.
    const engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    filter.Q.value = 2.2;
    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    const oscB = ctx.createOscillator();
    oscB.type = 'square';
    oscB.detune.value = -1210; // an octave and a shade below
    const subGain = ctx.createGain();
    subGain.gain.value = 0.5;
    oscA.connect(filter);
    oscB.connect(subGain).connect(filter);
    filter.connect(engineGain).connect(this.master);
    oscA.start();
    oscB.start();

    // Wind: looping noise through a band-pass that opens with airspeed.
    const noise = ctx.createBufferSource();
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.72 + white * 0.28; // soften toward pink
      data[i] = last * 2.4;
    }
    noise.buffer = buffer;
    noise.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 700;
    windFilter.Q.value = 0.6;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    noise.connect(windFilter).connect(windGain).connect(this.master);
    noise.start();

    this.engineNodes = { oscA, oscB, filter, engineGain, windFilter, windGain };
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 0.85;
  }

  // Called every frame while flying; all changes are smoothed ramps.
  update(plane, flying) {
    if (!this.ctx || !this.engineNodes) return;
    const t = this.ctx.currentTime;
    const n = this.engineNodes;
    const rpm = flying && plane.fuel > 0 ? 52 + plane.throttle * 88 : 0;
    n.oscA.frequency.setTargetAtTime(Math.max(rpm, 1), t, 0.09);
    n.oscB.frequency.setTargetAtTime(Math.max(rpm, 1), t, 0.09);
    n.filter.frequency.setTargetAtTime(320 + plane.throttle * 900, t, 0.12);
    n.engineGain.gain.setTargetAtTime(flying && plane.fuel > 0 ? 0.055 + plane.throttle * 0.075 : 0, t, 0.15);
    const wind = flying ? Math.max(0, (plane.speed - 34) / 105) : 0;
    n.windGain.gain.setTargetAtTime(wind * 0.16, t, 0.2);
    n.windFilter.frequency.setTargetAtTime(520 + plane.speed * 9, t, 0.2);
  }

  tone(freq, { type = 'sine', gain = 0.16, attack = 0.01, decay = 0.32, delay = 0, slideTo = null } = {}) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + decay);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(gain, start + attack);
    g.gain.exponentialRampToValueAtTime(0.0008, start + decay);
    osc.connect(g).connect(this.master);
    osc.start(start);
    osc.stop(start + decay + 0.05);
  }

  noiseBurst({ gain = 0.3, decay = 0.5, freq = 300 } = {}) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    const buffer = ctx.createBuffer(1, ctx.sampleRate * decay, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.value = gain;
    source.connect(filter).connect(g).connect(this.master);
    source.start();
  }

  play(event) {
    if (!this.ctx) return;
    switch (event) {
      case 'ring':
        // A little major arpeggio, the sound of a gate well flown.
        this.tone(880, { decay: 0.34, gain: 0.14 });
        this.tone(1174.7, { decay: 0.4, gain: 0.13, delay: 0.07 });
        this.tone(1568, { decay: 0.55, gain: 0.12, delay: 0.14 });
        break;
      case 'miss':
        this.tone(392, { type: 'triangle', decay: 0.28, gain: 0.1, slideTo: 330 });
        break;
      case 'stall':
        this.tone(1244, { type: 'square', decay: 0.16, gain: 0.045 });
        this.tone(1244, { type: 'square', decay: 0.16, gain: 0.045, delay: 0.22 });
        break;
      case 'warn':
        this.tone(740, { type: 'triangle', decay: 0.22, gain: 0.12 });
        this.tone(740, { type: 'triangle', decay: 0.22, gain: 0.12, delay: 0.3 });
        break;
      case 'land':
        this.noiseBurst({ gain: 0.2, decay: 0.35, freq: 520 });
        this.tone(196, { type: 'sine', decay: 0.4, gain: 0.16 });
        break;
      case 'crash':
        this.noiseBurst({ gain: 0.5, decay: 0.9, freq: 240 });
        this.tone(82, { type: 'sine', decay: 0.9, gain: 0.3, slideTo: 44 });
        break;
      case 'finish':
        [523.3, 659.3, 784, 1046.5].forEach((f, i) =>
          this.tone(f, { decay: 0.6, gain: 0.13, delay: i * 0.13 }));
        break;
      case 'click':
        this.tone(660, { type: 'triangle', decay: 0.09, gain: 0.07 });
        break;
      default:
        break;
    }
  }
}

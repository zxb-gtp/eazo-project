/**
 * Real-time Web Audio step sequencer from the reference Demo.
 * No audio files, no offline render wait — audio clock doubles as chart clock.
 */

const PROGRESSION = [
  [45, 48, 52],
  [41, 45, 48],
  [48, 52, 55],
  [43, 47, 50],
];

function midiToHz(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

function createNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * 0.5);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

export class DemoSynthAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private schedTimer: ReturnType<typeof setInterval> | null = null;
  private audioStart = 0;
  private nextStep = 0;
  private nextStepTime = 0;
  private stepDur = 0;
  private rootShift = 0;
  private bpm = 120;
  private duration = 24;
  private playing = false;
  private disposed = false;

  prepare(): boolean {
    if (this.ctx) return true;
    if (this.disposed || typeof window === "undefined") return false;
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return false;
    try {
      const ctx = new AC();
      const master = ctx.createGain();
      master.gain.value = 0.26;
      if (ctx.createDynamicsCompressor) {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 18;
        comp.ratio.value = 4;
        comp.attack.value = 0.004;
        comp.release.value = 0.18;
        master.connect(comp);
        comp.connect(ctx.destination);
      } else {
        master.connect(ctx.destination);
      }
      this.ctx = ctx;
      this.master = master;
      this.noiseBuffer = createNoiseBuffer(ctx);
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      return true;
    } catch {
      this.ctx = null;
      this.master = null;
      return false;
    }
  }

  songTime(): number {
    if (!this.ctx) return 0;
    return this.ctx.currentTime - this.audioStart;
  }

  async begin(bpm: number, chartSeed: number, durationSec: number): Promise<boolean> {
    if (!this.prepare() || !this.ctx) return false;
    if (this.ctx.state === "suspended") {
      try {
        await this.ctx.resume();
      } catch {
        return false;
      }
    }
    if (this.disposed || !this.ctx) return false;
    this.bpm = bpm;
    this.duration = durationSec;
    this.audioStart = this.ctx.currentTime + 0.12;
    this.stepDur = 60 / this.bpm / 4;
    this.nextStep = 0;
    this.nextStepTime = this.audioStart;
    this.rootShift = ((Number(chartSeed) || 1) % 5) - 2;
    this.playing = true;
    if (this.schedTimer) clearInterval(this.schedTimer);
    this.schedTimer = setInterval(() => this.scheduleAhead(), 25);
    this.scheduleAhead();
    return true;
  }

  async pause(): Promise<void> {
    this.playing = false;
    if (this.ctx && this.ctx.state === "running") {
      try {
        await this.ctx.suspend();
      } catch {
        // ignore suspend failures
      }
    }
  }

  async resume(): Promise<boolean> {
    if (!this.ctx) return false;
    try {
      if (this.ctx.state === "suspended") await this.ctx.resume();
    } catch {
      return false;
    }
    this.playing = true;
    if (this.schedTimer) clearInterval(this.schedTimer);
    this.schedTimer = setInterval(() => this.scheduleAhead(), 25);
    this.scheduleAhead();
    return true;
  }

  private hz(midi: number): number {
    return midiToHz(midi + this.rootShift);
  }

  private scheduleAhead(): void {
    if (!this.playing || !this.ctx || this.disposed) return;
    if (this.ctx.state !== "running") return;
    const horizon = this.ctx.currentTime + 0.13;
    let guard = 0;
    while (this.nextStepTime < horizon && this.nextStep * this.stepDur < this.duration + 0.9 && guard < 12) {
      try {
        this.scheduleStep(this.nextStep, this.nextStepTime);
      } catch {
        // never break the scheduler loop
      }
      this.nextStep++;
      this.nextStepTime += this.stepDur;
      guard++;
    }
  }

  private scheduleStep(step: number, when: number): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const s16 = step % 16;
    const bar = Math.floor(step / 16) % 4;
    const beat = 60 / this.bpm;
    const chord = PROGRESSION[bar];
    if (s16 === 0 || s16 === 8) this.playKick(ctx, master, when);
    if (s16 === 4 || s16 === 12) this.playSnare(ctx, master, when);
    if (s16 % 2 === 0) this.playHat(ctx, master, when, s16 % 4 === 0 ? 0.15 : 0.09);
    if (s16 % 4 === 0) this.playBass(ctx, master, when, this.hz(chord[0] - 12), this.stepDur * 3.6, 0.2);
    if (s16 % 2 === 0) {
      const noteIdx = [0, 1, 2, 1, 2, 0, 1, 2][(s16 / 2) % 8];
      const octave = s16 % 8 === 4 ? 24 : 12;
      this.playArp(ctx, master, when, this.hz(chord[noteIdx] + octave), this.stepDur * 1.6, 0.09);
    }
    if (s16 === 0) this.playPad(ctx, master, when, chord.map((n) => this.hz(n + 12)), beat * 4, 0.033);
  }

  private playKick(ctx: AudioContext, master: GainNode, when: number): void {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(145, when);
    osc.frequency.exponentialRampToValueAtTime(44, when + 0.12);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(0.85, when + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.24);
    osc.connect(g);
    g.connect(master);
    osc.start(when);
    osc.stop(when + 0.26);
  }

  private playSnare(ctx: AudioContext, master: GainNode, when: number): void {
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 1100;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(0.32, when + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.16);
      src.connect(hp);
      hp.connect(g);
      g.connect(master);
      src.start(when);
      src.stop(when + 0.18);
    }
    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(185, when);
    og.gain.setValueAtTime(0.0001, when);
    og.gain.exponentialRampToValueAtTime(0.1, when + 0.003);
    og.gain.exponentialRampToValueAtTime(0.0001, when + 0.09);
    osc.connect(og);
    og.connect(master);
    osc.start(when);
    osc.stop(when + 0.1);
  }

  private playHat(ctx: AudioContext, master: GainNode, when: number, vol: number): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 6800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(Math.max(0.01, vol), when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.045);
    src.connect(hp);
    hp.connect(g);
    g.connect(master);
    src.start(when);
    src.stop(when + 0.055);
  }

  private playBass(ctx: AudioContext, master: GainNode, when: number, frequency: number, dur: number, vol: number): void {
    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(frequency, when);
    lp.type = "lowpass";
    lp.frequency.value = 430;
    lp.Q.value = 0.8;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(vol, when + 0.012);
    g.gain.exponentialRampToValueAtTime(vol * 0.55, when + dur * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.connect(lp);
    lp.connect(g);
    g.connect(master);
    osc.start(when);
    osc.stop(when + dur + 0.02);
  }

  private playArp(ctx: AudioContext, master: GainNode, when: number, frequency: number, dur: number, vol: number): void {
    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(frequency, when);
    lp.type = "lowpass";
    lp.frequency.value = 2200;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(vol, when + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.connect(lp);
    lp.connect(g);
    g.connect(master);
    osc.start(when);
    osc.stop(when + dur + 0.02);
  }

  private playPad(ctx: AudioContext, master: GainNode, when: number, freqs: number[], dur: number, vol: number): void {
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 900;
    lp.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(vol, when + 0.35);
    g.gain.setValueAtTime(vol, when + Math.max(0.4, dur - 0.45));
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    lp.connect(g);
    g.connect(master);
    freqs.forEach((f, i) => {
      [-5, 5].forEach((detune) => {
        const osc = ctx.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(f, when);
        osc.detune.value = detune + i;
        osc.connect(lp);
        osc.start(when);
        osc.stop(when + dur + 0.05);
      });
    });
  }

  finishAudio(): void {
    this.playing = false;
    if (this.schedTimer) {
      clearInterval(this.schedTimer);
      this.schedTimer = null;
    }
    const ctx = this.ctx;
    const master = this.master;
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    if (ctx) {
      try {
        if (master) {
          master.gain.cancelScheduledValues(ctx.currentTime);
          master.gain.setTargetAtTime(0, ctx.currentTime, 0.07);
        }
      } catch {
        // ignore fade errors
      }
      setTimeout(() => {
        try {
          void ctx.close();
        } catch {
          // ignore close errors
        }
      }, 420);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.playing = false;
    if (this.schedTimer) {
      clearInterval(this.schedTimer);
      this.schedTimer = null;
    }
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    if (ctx) {
      try {
        void ctx.close();
      } catch {
        // ignore
      }
    }
  }
}

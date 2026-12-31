import { mulberry32, pick } from "./rng";

const SONG_S = 48;
const SAMPLE_RATE = 44100;

/* ---------------------------------------------------------------- *
 *  Procedural synthwave generator — renders a deterministic track   *
 *  into an AudioBuffer via OfflineAudioContext. Same (bpm, seed)   *
 *  always yields the same song, so it doubles as the AI-music       *
 *  engine when no hosted music model is configured.                 *
 * ---------------------------------------------------------------- */

interface FreqSet {
  bass: number;
  chord: number[];
}

// i–VI–III–VII in A minor, tuned to a base root chosen by seed.
const PROGRESSION: FreqSet[] = [
  { bass: 55.0, chord: [110.0, 130.81, 164.81] }, // Am
  { bass: 43.65, chord: [87.31, 110.0, 130.81] }, // F
  { bass: 65.41, chord: [130.81, 164.81, 196.0] }, // C
  { bass: 49.0, chord: [98.0, 123.47, 146.83] }, // G
];

const PENTATONIC = [0, 3, 5, 7, 10]; // minor pentatonic semitones from root

function makeNoiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.floor(seconds * ctx.sampleRate), ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

export function renderSynthwave(bpmRaw: number, seed: number): Promise<AudioBuffer> {
  const bpm = Math.min(220, Math.max(60, Math.round(bpmRaw)));
  const ctx = new OfflineAudioContext(2, SAMPLE_RATE * SONG_S, SAMPLE_RATE);
  const master = ctx.createGain();
  master.gain.value = 0.85;
  master.connect(ctx.destination);

  const rng = mulberry32(seed * 40503 + bpm * 7);
  const beat = 60 / bpm;
  const bars = Math.floor(SONG_S / (beat * 4));
  const noise = makeNoiseBuffer(ctx, 0.4);
  const rootMul = pick(rng, [1, 1.06, 0.94, 1.12]);

  const kick = (t: number) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(44, t + 0.11);
    g.gain.setValueAtTime(1.0, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
    osc.connect(g).connect(master);
    osc.start(t);
    osc.stop(t + 0.28);
  };

  const hat = (t: number, open = false) => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const g = ctx.createGain();
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 7500;
    const dur = open ? 0.18 : 0.05;
    g.gain.setValueAtTime(open ? 0.22 : 0.16, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(hp).connect(g).connect(master);
    src.start(t);
    src.stop(t + dur + 0.02);
  };

  const snare = (t: number) => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1900;
    bp.Q.value = 0.9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    src.connect(bp).connect(g).connect(master);
    src.start(t);
    src.stop(t + 0.2);
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(190, t);
    osc.frequency.exponentialRampToValueAtTime(120, t + 0.08);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.28, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    osc.connect(og).connect(master);
    osc.start(t);
    osc.stop(t + 0.12);
  };

  const bassNote = (t: number, freq: number, dur: number) => {
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.value = freq * rootMul;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 380;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.32, t + 0.012);
    g.gain.setValueAtTime(0.32, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(lp).connect(g).connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  };

  const padChord = (t: number, freqs: number[], dur: number) => {
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = f * rootMul * (i === 2 ? 1.002 : 1);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 950;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.05, t + 0.6);
      g.gain.setValueAtTime(0.05, t + dur - 0.7);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(lp).connect(g).connect(master);
      osc.start(t);
      osc.stop(t + dur + 0.1);
    });
  };

  const leadNote = (t: number, freq: number, dur: number) => {
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.value = freq * rootMul;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.14, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    const delay = ctx.createDelay();
    delay.delayTime.value = beat * 0.75;
    const fb = ctx.createGain();
    fb.gain.value = 0.3;
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    osc.connect(g).connect(master);
    g.connect(delay);
    delay.connect(fb).connect(delay);
    delay.connect(wet).connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.6);
  };

  const rootFreq = 110.0 * rootMul; // A3-ish
  const leadPattern: number[] = [];
  const leadNotes = 10 + Math.floor(rng() * 8);
  for (let i = 0; i < leadNotes; i++) {
    const semi = pick(rng, PENTATONIC) + (rng() < 0.3 ? 12 : 0);
    leadPattern.push(rootFreq * Math.pow(2, semi / 12));
  }

  let li = 0;
  for (let bar = 0; bar < bars; bar++) {
    const chord = PROGRESSION[bar % PROGRESSION.length];
    const barStart = bar * beat * 4;
    padChord(barStart, chord.chord, beat * 4);

    for (let b = 0; b < 4; b++) {
      const t = barStart + b * beat;
      kick(t);
      if (b % 2 === 1) snare(t);
      hat(t + beat * 0.5, false);
      // bass 8ths
      bassNote(t, chord.bass, beat * 0.85);
      if (rng() < 0.25) bassNote(t + beat * 0.5, chord.bass, beat * 0.4);
    }
    // lead fills
    const leadSlots = 2 + (rng() < 0.4 ? 1 : 0);
    for (let s = 0; s < leadSlots; s++) {
      const at = barStart + (0.5 + s) * beat * (4 / leadSlots);
      if (li < leadPattern.length && rng() < 0.8) {
        leadNote(at, leadPattern[li], beat * 1.2);
        li++;
      }
    }
  }

  return ctx.startRendering();
}

/* ---------------------------------------------------------------- *
 *  Playback wrapper: plays either a synthesized buffer or the       *
 *  user's imported audio, and reports song time for note judging.   *
 * ---------------------------------------------------------------- */

export class RhythmAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private source: AudioBufferSourceNode | null = null;
  private buffer: AudioBuffer | null = null;
  private startedAt = 0;
  /** Player-adjustable judgment offset (ms). Negative shifts the chart earlier. */
  private offsetMs = 0;
  playing = false;

  private ensureCtx(): AudioContext {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  /** Render + load a synthesized track. */
  async loadSynth(bpm: number, seed: number): Promise<void> {
    this.stop();
    this.buffer = await renderSynthwave(bpm, seed);
  }

  /** Load an imported audio buffer. */
  loadBuffer(buffer: AudioBuffer): void {
    this.stop();
    this.buffer = buffer;
  }

  /** Fetch and decode a remote (short-lived signed) audio URL. */
  async loadAudioUrl(url: string): Promise<void> {
    this.stop();
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`audio_load_failed:${response.status}`);
    }
    const encoded = await response.arrayBuffer();
    const ctx = this.ensureCtx();
    this.buffer = await ctx.decodeAudioData(encoded.slice(0));
  }

  play(): void {
    if (!this.buffer) return;
    const ctx = this.ensureCtx();
    this.stopSource();
    const src = ctx.createBufferSource();
    src.buffer = this.buffer;
    src.loop = false;
    src.connect(this.master!);
    const offset = ctx.currentTime + 0.08;
    src.start(offset);
    this.source = src;
    this.startedAt = offset;
    this.playing = true;
  }

  /** Player-adjustable judgment offset (ms). Negative shifts the chart earlier. */
  setOffset(ms: number): void {
    this.offsetMs = Math.max(-150, Math.min(150, ms));
  }

  /** Audio output latency in ms; browsers without outputLatency fall back to baseLatency. */
  private outputLatencyMs(): number {
    if (!this.ctx) return 0;
    const out = (this.ctx as AudioContext & { outputLatency?: number }).outputLatency;
    if (typeof out === "number" && Number.isFinite(out) && out > 0) return out * 1000;
    const base = this.ctx.baseLatency;
    return typeof base === "number" && Number.isFinite(base) ? base * 1000 : 0;
  }

  /**
   * Song time in ms as the player *hears* it. ctx.currentTime is the render
   * clock, so subtract output latency before judging/animating; otherwise the
   * chart runs ahead of the audio by L ms on every device (and by 40-200 ms
   * on Bluetooth). Both judging and frame() read this, so audio and visuals
   * stay on one clock.
   */
  songTime(): number {
    if (!this.ctx || !this.playing) return 0;
    return Math.max(0, (this.ctx.currentTime - this.startedAt) * 1000 - this.outputLatencyMs() + this.offsetMs);
  }

  /**
   * Contingent hit sound, triggered by player input only — never baked into
   * the deterministic 48s track. 45ms is shorter than the densest 125ms note
   * spacing and longer than the ~20ms auditory asynchrony threshold.
   */
  hit(kind: "perfect" | "great" | "miss" | "hold"): void {
    if (!this.playing) return;
    const ctx = this.ensureCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const freq = kind === "perfect" ? 1320 : kind === "great" ? 880 : kind === "hold" ? 1100 : 180;
    const dur = kind === "miss" ? 0.06 : 0.045;
    const peak = kind === "miss" ? 0.05 : kind === "great" ? 0.1 : 0.14;
    osc.type = kind === "miss" ? "sine" : "triangle";
    osc.frequency.setValueAtTime(freq, now);
    if (kind === "miss") osc.frequency.exponentialRampToValueAtTime(120, now + dur);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g).connect(this.master!);
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  durationMs(): number {
    return this.buffer ? this.buffer.duration * 1000 : 0;
  }

  private stopSource(): void {
    if (this.source) {
      try {
        this.source.onended = null;
        this.source.stop();
      } catch {
        /* already stopped */
      }
      this.source.disconnect();
      this.source = null;
    }
    this.playing = false;
  }

  stop(): void {
    this.stopSource();
  }

  /** Release the context entirely (on unmount). */
  dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.master = null;
    }
  }
}

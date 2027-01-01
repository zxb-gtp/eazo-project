/**
 * PreviewSynth — Web Audio lookahead scheduler for the player detail layer preview.
 * Mirrors Demo preview state, ensurePreviewAudio, schedulePreviewAudio, start/pause/finish/stop/seek (lines 1731-2178).
 */

import {
  PV_PROGRESSION,
  pvArp,
  pvBass,
  pvHat,
  pvKick,
  pvNoiseBuffer,
  pvPad,
  pvSnare,
  pvHz,
} from "./preview-voices";

export interface PreviewSynthCallbacks {
  onPlayChange: (playing: boolean) => void;
  onProgress: (offsetSec: number, durationSec: number) => void;
  onError: (code: "unsupported" | "start_failed") => void;
}

export class PreviewSynth {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private raf = 0;
  private playing = false;
  private duration = 48;
  private offset = 0;
  private startedAt = 0;
  private nextStep = 0;
  private nextStepTime = 0;
  private stepDur = 0.125;
  private rootShift = 0;
  private bpm = 120;
  private disposed = false;

  constructor(private readonly cb: PreviewSynthCallbacks) {}

  load(params: { bpm: number; durationMs: number; chartSeed: number }): void {
    this.stop();
    this.bpm = params.bpm || 120;
    this.duration = Math.max(1, (params.durationMs || 48000) / 1000);
    this.stepDur = 60 / this.bpm / 4;
    this.rootShift = ((Number(params.chartSeed) || 1) % 5) - 2;
    this.offset = 0;
    this.cb.onPlayChange(false);
    this.cb.onProgress(0, this.duration);
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  private ensureAudio(): boolean {
    if (this.ctx) return true;
    const AC =
      typeof window !== "undefined"
        ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
    if (!AC) return false;
    try {
      const ctx = new AC();
      const master = ctx.createGain();
      master.gain.value = 0.22;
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
      this.noise = pvNoiseBuffer(ctx);
      return true;
    } catch {
      this.ctx = null;
      this.master = null;
      return false;
    }
  }

  private scheduleStep(step: number, when: number): void {
    const ctx = this.ctx;
    const out = this.master;
    if (!ctx || !out) return;
    const s16 = step % 16;
    const bar = Math.floor(step / 16) % 4;
    const chord = PV_PROGRESSION[bar];
    const beat = 60 / (this.bpm || 120);
    if (s16 === 0 || s16 === 8) pvKick(ctx, out, when);
    if (s16 === 4 || s16 === 12) pvSnare(ctx, out, this.noise, when);
    if (s16 % 2 === 0) pvHat(ctx, out, this.noise, when, s16 % 4 === 0 ? 0.12 : 0.07);
    if (s16 % 4 === 0) pvBass(ctx, out, when, pvHz(chord[0] - 12, this.rootShift), this.stepDur * 3.4, 0.18);
    if (s16 % 2 === 0) {
      const idx = [0, 1, 2, 1, 2, 0, 1, 2][(s16 / 2) % 8];
      pvArp(ctx, out, when, pvHz(chord[idx] + 12, this.rootShift), this.stepDur * 1.4, 0.075);
    }
    if (s16 === 0) pvPad(ctx, out, when, chord.map((n) => pvHz(n + 12, this.rootShift)), beat * 4, 0.028);
  }

  private scheduleAudio = (): void => {
    if (!this.playing || !this.ctx || this.ctx.state !== "running") return;
    const horizon = this.ctx.currentTime + 0.13;
    let guard = 0;
    while (this.nextStepTime < horizon && this.nextStep * this.stepDur < this.duration && guard < 12) {
      try {
        this.scheduleStep(this.nextStep, this.nextStepTime);
      } catch {
        // ignore individual voice scheduling failures like Demo
      }
      this.nextStep++;
      this.nextStepTime += this.stepDur;
      guard++;
    }
  };

  private loop = (): void => {
    if (!this.playing) return;
    const t = this.ctx ? this.ctx.currentTime - this.startedAt : this.offset;
    if (t >= this.duration) {
      this.finish();
      return;
    }
    this.offset = Math.max(0, t);
    this.cb.onProgress(this.offset, this.duration);
    this.raf = requestAnimationFrame(this.loop);
  };

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  play(): void {
    if (this.disposed) return;
    if (!this.ensureAudio()) {
      this.cb.onError("unsupported");
      return;
    }
    const ctx = this.ctx!;
    if (this.offset >= this.duration - 0.06) this.offset = 0;
    this.playing = true;
    this.startedAt = ctx.currentTime - this.offset;
    this.nextStep = Math.ceil(this.offset / this.stepDur);
    this.nextStepTime = this.startedAt + this.nextStep * this.stepDur;
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(this.scheduleAudio, 25);
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {
        this.pause();
        this.cb.onError("start_failed");
      });
    }
    this.scheduleAudio();
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.loop);
    this.cb.onPlayChange(true);
  }

  pause(): void {
    if (!this.playing) return;
    const ctx = this.ctx;
    this.offset = ctx ? Math.max(0, Math.min(this.duration, ctx.currentTime - this.startedAt)) : this.offset;
    this.playing = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    if (ctx && ctx.state === "running") ctx.suspend().catch(() => {});
    this.cb.onPlayChange(false);
    this.cb.onProgress(this.offset, this.duration);
  }

  private closeContext(delayMs: number): void {
    const ctx = this.ctx;
    const master = this.master;
    this.ctx = null;
    this.master = null;
    this.noise = null;
    if (ctx) {
      try {
        if (master) master.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
      } catch {
        // ignore audio param errors during teardown
      }
      setTimeout(() => {
        try {
          void ctx.close();
        } catch {
          // already closed
        }
      }, delayMs);
    }
  }

  private finish(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    this.playing = false;
    this.offset = 0;
    this.closeContext(90);
    this.cb.onPlayChange(false);
    this.cb.onProgress(0, this.duration);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    this.playing = false;
    this.offset = 0;
    if (this.ctx) {
      try {
        if (this.master) {
          this.master.gain.cancelScheduledValues(this.ctx.currentTime);
          this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
        }
      } catch {
        // ignore audio param errors during teardown
      }
    }
    this.closeContext(110);
    this.cb.onPlayChange(false);
    this.cb.onProgress(0, this.duration);
  }

  seekRatio(ratio: number): void {
    const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
    const target = clamped * (this.duration || 1);
    this.offset = target;
    if (this.ctx && this.playing) {
      this.startedAt = this.ctx.currentTime - target;
      this.nextStep = Math.ceil(target / this.stepDur);
      this.nextStepTime = this.startedAt + this.nextStep * this.stepDur;
    }
    this.cb.onProgress(target, this.duration);
  }

  dispose(): void {
    this.stop();
    this.disposed = true;
  }
}

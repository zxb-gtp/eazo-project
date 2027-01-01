/**
 * Real-audio Web Audio player for rhythm gameplay.
 * Plays an AudioBuffer (imported original / AI MP3 / local-synth render) through an
 * AudioBufferSourceNode and exposes songTime() driven by AudioContext.currentTime,
 * so chart notes, lyrics and judgement all share one hardware audio clock.
 *
 * Pause stops the source node and freezes offsetSec (without suspending AudioContext,
 * which is fragile in iOS/WebView); resume creates a fresh source from offsetSec.
 * Unexpected OS/WebView suspension triggers onAutoPause so gameplay pauses in sync.
 */
export class TrackBufferPlayer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private source: AudioBufferSourceNode | null = null;
  private activeToken: object | null = null;
  private buffer: AudioBuffer | null = null;
  private durationSec = 0;
  private anchorCtxTime = 0;
  private offsetSec = 0;
  private playing = false;
  private paused = false;
  private disposed = false;

  onAutoPause: (() => void) | null = null;
  onNaturalEnd: (() => void) | null = null;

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
      master.gain.value = 0.85;
      if (ctx.createDynamicsCompressor) {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -8;
        comp.knee.value = 12;
        comp.ratio.value = 4;
        comp.attack.value = 0.003;
        comp.release.value = 0.15;
        master.connect(comp);
        comp.connect(ctx.destination);
      } else {
        master.connect(ctx.destination);
      }
      this.ctx = ctx;
      this.master = master;
      ctx.onstatechange = () => {
        if (!this.ctx || this.disposed) return;
        if ((this.ctx.state === "suspended" || this.ctx.state === "interrupted") && this.playing && !this.paused) {
          this.onAutoPause?.();
        }
      };
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      return true;
    } catch {
      this.ctx = null;
      this.master = null;
      return false;
    }
  }

  get context(): AudioContext | null {
    return this.ctx;
  }

  get isPlaying(): boolean {
    return this.playing && !this.paused;
  }

  get duration(): number {
    return this.durationSec;
  }

  async decode(arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
    if (!this.prepare() || !this.ctx) throw new Error("audio_context_unavailable");
    return this.ctx.decodeAudioData(arrayBuffer.slice(0));
  }

  /** Create an AudioBuffer from stereo Float32 PCM (browser handles resampling at playback). */
  createStereoBuffer(left: Float32Array, right: Float32Array, sampleRate: number): AudioBuffer {
    if (!this.prepare() || !this.ctx) throw new Error("audio_context_unavailable");
    const buf = this.ctx.createBuffer(2, left.length, sampleRate);
    buf.copyToChannel(left as Float32Array<ArrayBuffer>, 0);
    buf.copyToChannel(right as Float32Array<ArrayBuffer>, 1);
    return buf;
  }

  loadBuffer(buffer: AudioBuffer, durationSec?: number): void {
    this.stopSource();
    this.buffer = buffer;
    this.durationSec = Math.max(1, Math.min(durationSec ?? buffer.duration, buffer.duration));
    this.offsetSec = 0;
    this.playing = false;
    this.paused = false;
  }

  songTime(): number {
    if (!this.ctx || !this.buffer) return 0;
    if (!this.playing || this.paused) return this.offsetSec;
    return Math.max(0, this.ctx.currentTime - this.anchorCtxTime);
  }

  async begin(): Promise<boolean> {
    if (!this.buffer || !this.prepare() || !this.ctx) return false;
    try {
      if (this.ctx.state !== "running") await this.ctx.resume();
      if (this.ctx.state !== "running") return false;
    } catch {
      return false;
    }
    this.stopSource();
    this.offsetSec = 0;
    this.paused = false;
    this.playing = true;
    this.startSourceAt(0);
    return true;
  }

  async pause(): Promise<void> {
    if (!this.playing || this.paused) return;
    this.offsetSec = Math.min(this.durationSec, this.songTime());
    this.paused = true;
    this.stopSource();
  }

  async resume(): Promise<boolean> {
    if (!this.buffer || !this.prepare() || !this.ctx || this.disposed) return false;
    try {
      await this.ctx.resume();
      if (this.ctx.state !== "running") return false;
    } catch {
      return false;
    }
    if (this.durationSec - this.offsetSec <= 0.05) return false;
    this.paused = false;
    this.playing = true;
    this.startSourceAt(this.offsetSec);
    return true;
  }

  finishAudio(): void {
    this.playing = false;
    this.paused = false;
    this.stopSource();
  }

  dispose(): void {
    this.disposed = true;
    this.playing = false;
    this.paused = false;
    this.stopSource();
    this.buffer = null;
    if (this.ctx) {
      this.ctx.onstatechange = null;
      this.ctx.close().catch(() => {});
      this.ctx = null;
      this.master = null;
    }
  }

  private startSourceAt(offsetInSong: number): void {
    if (!this.ctx || !this.master || !this.buffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.master);
    const token = {};
    this.activeToken = token;
    src.onended = () => {
      if (this.activeToken !== token || this.disposed) return;
      if (this.playing && !this.paused) {
        this.playing = false;
        this.onNaturalEnd?.();
      }
    };
    this.source = src;
    this.anchorCtxTime = this.ctx.currentTime + 0.04;
    const remaining = Math.max(0.05, this.durationSec - offsetInSong);
    src.start(this.anchorCtxTime, offsetInSong, remaining);
  }

  private stopSource(): void {
    this.activeToken = null;
    if (this.source) {
      this.source.onended = null;
      try {
        this.source.stop();
      } catch {
        // already stopped
      }
      try {
        this.source.disconnect();
      } catch {
        // already disconnected
      }
      this.source = null;
    }
  }
}

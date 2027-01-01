/**
 * Web Audio voice primitives for the Demo detail-page preview synth.
 * Parameters mirror Demo pvNoiseBuffer / pvKick / pvSnare / pvHat / pvBass / pvArp / pvPad (lines 1942-2022).
 */

export const PV_PROGRESSION = [
  [45, 48, 52],
  [41, 45, 48],
  [48, 52, 55],
  [43, 47, 50],
];

export function pvNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * 0.4);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

export function pvHz(m: number, rootShift: number): number {
  return 440 * Math.pow(2, (m + rootShift - 69) / 12);
}

export function pvKick(ctx: AudioContext, out: AudioNode, when: number): void {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(140, when);
  o.frequency.exponentialRampToValueAtTime(44, when + 0.12);
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(0.75, when + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.23);
  o.connect(g);
  g.connect(out);
  o.start(when);
  o.stop(when + 0.25);
}

export function pvSnare(ctx: AudioContext, out: AudioNode, noise: AudioBuffer | null, when: number): void {
  if (noise) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 1200;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(0.2, when + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.14);
    src.connect(hp);
    hp.connect(g);
    g.connect(out);
    src.start(when);
    src.stop(when + 0.16);
  }
  const o = ctx.createOscillator();
  const og = ctx.createGain();
  o.type = "triangle";
  o.frequency.setValueAtTime(180, when);
  og.gain.setValueAtTime(0.0001, when);
  og.gain.exponentialRampToValueAtTime(0.07, when + 0.003);
  og.gain.exponentialRampToValueAtTime(0.0001, when + 0.08);
  o.connect(og);
  og.connect(out);
  o.start(when);
  o.stop(when + 0.09);
}

export function pvHat(ctx: AudioContext, out: AudioNode, noise: AudioBuffer | null, when: number, vol: number): void {
  if (!noise) return;
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 7000;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(Math.max(0.01, vol), when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.04);
  src.connect(hp);
  hp.connect(g);
  g.connect(out);
  src.start(when);
  src.stop(when + 0.05);
}

export function pvBass(ctx: AudioContext, out: AudioNode, when: number, frequency: number, dur: number, vol: number): void {
  const o = ctx.createOscillator();
  const lp = ctx.createBiquadFilter();
  const g = ctx.createGain();
  o.type = "sawtooth";
  o.frequency.setValueAtTime(frequency, when);
  lp.type = "lowpass";
  lp.frequency.value = 430;
  lp.Q.value = 0.8;
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(vol, when + 0.012);
  g.gain.exponentialRampToValueAtTime(vol * 0.55, when + dur * 0.55);
  g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  o.connect(lp);
  lp.connect(g);
  g.connect(out);
  o.start(when);
  o.stop(when + dur + 0.02);
}

export function pvArp(ctx: AudioContext, out: AudioNode, when: number, frequency: number, dur: number, vol: number): void {
  const o = ctx.createOscillator();
  const lp = ctx.createBiquadFilter();
  const g = ctx.createGain();
  o.type = "triangle";
  o.frequency.setValueAtTime(frequency, when);
  lp.type = "lowpass";
  lp.frequency.value = 2300;
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(vol, when + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  o.connect(lp);
  lp.connect(g);
  g.connect(out);
  o.start(when);
  o.stop(when + dur + 0.02);
}

export function pvPad(ctx: AudioContext, out: AudioNode, when: number, freqs: number[], dur: number, vol: number): void {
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
  g.connect(out);
  freqs.forEach((f, i) => {
    [-5, 5].forEach((detune) => {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.setValueAtTime(f, when);
      o.detune.value = detune + i;
      o.connect(lp);
      o.start(when);
      o.stop(when + dur + 0.05);
    });
  });
}

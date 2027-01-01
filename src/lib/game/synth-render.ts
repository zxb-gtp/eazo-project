import { mulberry32 } from "@/lib/game/rng";

export interface SynthRenderParams {
  bpm: number;
  seed: number;
  durationSec: number;
  templateId?: string;
  sampleRate?: number;
}

export interface SynthRenderOutput {
  sampleRate: number;
  left: Float32Array;
  right: Float32Array;
}

const NOTE_ROOTS = [
  [45, 52, 57, 60, 64], // Am
  [41, 48, 53, 57, 60], // F
  [48, 55, 60, 64, 67], // C
  [43, 50, 55, 59, 62], // G
] as const;

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Pure-JS deterministic synthwave renderer.
 * No Math.random, no OfflineAudioContext: identical params produce bit-identical PCM in Node and browsers.
 * Local-synth tracks are rendered from `(bpm, seed, durationSec, templateId)` on demand so a published
 * local_synth track plays the exact same audio on every device without uploading an MP3.
 */
export function renderDeterministicSynth(params: SynthRenderParams): SynthRenderOutput {
  const sampleRate = Math.max(8000, Math.min(48000, Math.round(params.sampleRate || 22050)));
  const durationSec = Math.max(0.25, Math.min(180, params.durationSec));
  const length = Math.floor(sampleRate * durationSec);
  const left = new Float32Array(length);
  const right = new Float32Array(length);

  const bpm = Math.max(50, Math.min(200, params.bpm || 120));
  const beatSec = 60 / bpm;
  const stepSec = beatSec / 4; // 16th grid
  const seed = (params.seed >>> 0) || 1;
  const rng = mulberry32(seed);
  const noiseTable = new Float32Array(65536);
  for (let i = 0; i < noiseTable.length; i++) noiseTable[i] = rng() * 2 - 1;

  const brightness = params.templateId === "ring-12" ? 1.25 : params.templateId === "trackless-8" ? 1.12 : 1;
  const arpPattern = [0, 2, 4, 3, 1, 3, 4, 2];
  let noiseIdx = 0;
  let bassLp = 0;

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const stepPos = t / stepSec;
    const stepIndex = Math.floor(stepPos);
    const stepFrac = t - stepIndex * stepSec;
    const barIndex = Math.floor(stepIndex / 16);
    const chord = NOTE_ROOTS[barIndex % NOTE_ROOTS.length];
    const inBarStep = stepIndex % 16;

    let l = 0;
    let r = 0;

    // Kick on quarter notes.
    if (inBarStep % 4 === 0) {
      const kt = stepFrac;
      const kEnv = Math.exp(-kt / 0.11);
      const kFreq = 46 + 90 * Math.exp(-kt / 0.028);
      const kick = Math.sin(2 * Math.PI * kFreq * kt) * kEnv * 0.62;
      l += kick;
      r += kick;
    }

    // Snare on beats 2 and 4 (16th steps 4 and 12).
    if (inBarStep === 4 || inBarStep === 12) {
      const st = stepFrac;
      const sEnv = Math.exp(-st / 0.075);
      const n = noiseTable[(i * 7 + noiseIdx) & 65535];
      const snare = (n * 0.7 + Math.sin(2 * Math.PI * 185 * st) * 0.3) * sEnv * 0.32;
      l += snare * 0.95;
      r += snare * 1.05;
      noiseIdx = (noiseIdx + 13) & 65535;
    }

    // Closed hi-hat on offbeat 8ths.
    if (inBarStep % 4 === 2) {
      const ht = stepFrac;
      const hEnv = Math.exp(-ht / 0.022);
      const hat = noiseTable[(i * 3 + stepIndex * 31) & 65535] * hEnv * 0.1;
      l += hat * 0.7;
      r += hat * 1.2;
    }

    // Bass on 8ths following chord root.
    if (inBarStep % 2 === 0) {
      const bt = stepFrac;
      const bEnv = Math.min(1, bt / 0.004) * Math.exp(-bt / 0.2);
      const bf = midiToHz(chord[0]);
      const saw = 2 * ((bt * bf) % 1) - 1;
      bassLp += 0.18 * (saw - bassLp);
      const bass = bassLp * bEnv * 0.28;
      l += bass;
      r += bass;
    }

    // Lead arp on 16ths (skip a few steps deterministically by seed/pattern for groove).
    if (inBarStep % 2 === 0 || (seed + inBarStep) % 3 !== 0) {
      const noteIdx = arpPattern[(stepIndex + (seed % 5)) % arpPattern.length] % chord.length;
      const af = midiToHz(chord[noteIdx] + 12) * (brightness > 1.2 ? 1 : 1);
      const at = stepFrac;
      const aEnv = Math.min(1, at / 0.006) * Math.exp(-at / (0.09 * brightness));
      const tone =
        (Math.sin(2 * Math.PI * af * at) * 0.65 + Math.sin(2 * Math.PI * af * 2 * at) * 0.22) * aEnv * 0.14;
      const pan = 0.5 + 0.35 * Math.sin(stepIndex * 0.9);
      l += tone * (1 - pan * 0.5);
      r += tone * (0.5 + pan * 0.5);
    }

    // Short 40ms fade-in / fade-out to avoid clicks.
    const fadeSamples = Math.min(0.04 * sampleRate, length / 4);
    let fade = 1;
    if (i < fadeSamples) fade = i / fadeSamples;
    else if (i > length - fadeSamples) fade = (length - i) / fadeSamples;

    left[i] = Math.tanh(l * 1.1) * fade;
    right[i] = Math.tanh(r * 1.1) * fade;
  }

  return { sampleRate, left, right };
}

/** Standard 16-bit PCM WAV encoder (44-byte header) so Blob URLs work with any HTMLAudioElement. */
export function encodeWav16Bit(left: Float32Array, right: Float32Array, sampleRate: number): Uint8Array {
  const frames = Math.min(left.length, right.length);
  const dataBytes = frames * 4;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // stereo
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, Math.round(l * 32767), true);
    view.setInt16(offset + 2, Math.round(r * 32767), true);
    offset += 4;
  }
  return new Uint8Array(buf);
}

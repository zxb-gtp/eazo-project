import test from "node:test";
import assert from "node:assert/strict";
import { encodeWav16Bit, renderDeterministicSynth } from "./synth-render";

test("renderDeterministicSynth is bit-exact reproducible for identical params and differs by seed", () => {
  const p = { bpm: 128, seed: 424242, durationSec: 4, sampleRate: 22050, templateId: "lane-4" };
  const a = renderDeterministicSynth(p);
  const b = renderDeterministicSynth(p);
  const c = renderDeterministicSynth({ ...p, seed: 999 });
  assert.equal(a.left.length, Math.floor(22050 * 4));
  assert.equal(a.left.length, a.right.length);
  for (let i = 0; i < a.left.length; i++) {
    assert.equal(a.left[i], b.left[i], `left sample mismatch at ${i}`);
    assert.equal(a.right[i], b.right[i], `right sample mismatch at ${i}`);
    assert.ok(Number.isFinite(a.left[i]) && Math.abs(a.left[i]) <= 1, "samples bounded [-1, 1]");
  }
  let diff = 0;
  for (let i = 0; i < a.left.length; i += 17) {
    if (a.left[i] !== c.left[i]) diff++;
  }
  assert.ok(diff > 100, "different seed should produce a different track");
});

test("encodeWav16Bit produces valid RIFF/WAVE 16-bit stereo header and exact byte size", () => {
  const pcm = renderDeterministicSynth({ bpm: 120, seed: 7, durationSec: 1, sampleRate: 8000 });
  const wav = encodeWav16Bit(pcm.left, pcm.right, pcm.sampleRate);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(wav.length, 44 + pcm.left.length * 4);
  const tag = (off: number) => String.fromCharCode(wav[off], wav[off + 1], wav[off + 2], wav[off + 3]);
  assert.equal(tag(0), "RIFF");
  assert.equal(tag(8), "WAVE");
  assert.equal(view.getUint16(22, true), 2);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(24, true), 8000);
  assert.equal(view.getUint32(40, true), pcm.left.length * 4);
});

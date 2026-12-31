import test from "node:test";
import assert from "node:assert/strict";
import {
  detectAudioFormat,
  parseAudioDurationMs,
  parseMp3DurationMs,
  parseWavDurationMs,
} from "./audio-duration";

function makeWav(durationMs: number, sampleRate = 8000): Uint8Array {
  const channels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const dataSize = Math.round((byteRate * durationMs) / 1000);
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, channels * (bitsPerSample / 8), true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);
  return bytes;
}

function makeMp3(durationMs: number): Uint8Array {
  // MPEG1 Layer III, 128 kbps, 44.1 kHz, no padding: 417-byte frames, 1152 samples each.
  const frameSize = Math.floor((144 * 128_000) / 44_100);
  const frameDurationMs = (1152 / 44_100) * 1000;
  const frames = Math.ceil(durationMs / frameDurationMs);
  const bytes = new Uint8Array(frames * frameSize);
  for (let i = 0; i < frames; i++) {
    const offset = i * frameSize;
    bytes[offset] = 0xff;
    bytes[offset + 1] = 0xfb; // MPEG1, Layer III, no CRC
    bytes[offset + 2] = 0x90; // 128 kbps, 44.1 kHz, no padding
    bytes[offset + 3] = 0x00;
  }
  return bytes;
}

test("parses WAV duration from fmt/data chunks", () => {
  const wav = makeWav(46_500);
  assert.equal(detectAudioFormat(wav), "wav");
  assert.equal(parseWavDurationMs(wav), 46_500);
  assert.deepEqual(parseAudioDurationMs(wav), { format: "wav", durationMs: 46_500 });
});

test("parses CBR MP3 frame durations across 45-60s", () => {
  const mp3 = makeMp3(46_000);
  assert.equal(detectAudioFormat(mp3), "mp3");
  const duration = parseMp3DurationMs(mp3);
  assert.ok(duration !== null);
  assert.ok(duration >= 45_900 && duration <= 46_100, `unexpected duration ${duration}`);
});

test("rejects non-audio buffers", () => {
  const junk = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(detectAudioFormat(junk), null);
  assert.deepEqual(parseAudioDurationMs(junk), { format: null, durationMs: null });
});

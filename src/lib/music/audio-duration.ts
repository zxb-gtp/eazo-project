export type AudioFormat = "mp3" | "wav";

const MPEG1_LAYER3_BITRATES = [
  0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
];
const MPEG2_LAYER3_BITRATES = [
  0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
];
const MPEG1_LAYER1_BITRATES = [
  0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0,
];
const MPEG2_LAYER1_BITRATES = [
  0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0,
];
const MPEG1_LAYER2_BITRATES = [
  0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0,
];
const MPEG2_LAYER2_BITRATES = [
  0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
];

function ascii(buffer: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) out += String.fromCharCode(buffer[offset + i] ?? 0);
  return out;
}

function viewOf(buffer: Uint8Array): DataView {
  return new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

export function detectAudioFormat(buffer: Uint8Array, urlHint?: string): AudioFormat | null {
  if (
    buffer.length >= 12 &&
    ascii(buffer, 0, 4) === "RIFF" &&
    ascii(buffer, 8, 4) === "WAVE"
  ) {
    return "wav";
  }
  if (buffer.length >= 3 && ascii(buffer, 0, 3) === "ID3") return "mp3";
  if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return "mp3";

  const path = (urlHint ?? "").split(/[?#]/)[0].toLowerCase();
  if (path.endsWith(".wav")) return "wav";
  if (path.endsWith(".mp3")) return "mp3";
  return null;
}

/** Parses RIFF/WAVE duration from the fmt & data chunks. */
export function parseWavDurationMs(buffer: Uint8Array): number | null {
  if (
    buffer.length < 44 ||
    ascii(buffer, 0, 4) !== "RIFF" ||
    ascii(buffer, 8, 4) !== "WAVE"
  ) {
    return null;
  }
  const view = viewOf(buffer);
  let offset = 12;
  let byteRate = 0;
  let dataSize = 0;
  while (offset + 8 <= buffer.length) {
    const chunkId = ascii(buffer, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (chunkId === "fmt " && body + 16 <= buffer.length) {
      byteRate = view.getUint32(body + 8, true);
    } else if (chunkId === "data") {
      // Streaming WAVs sometimes carry 0/0xffffffff sizes; clamp to the file tail.
      dataSize = Math.min(chunkSize, buffer.length - body);
      if (dataSize > 0 && byteRate > 0) break;
    }
    offset = body + chunkSize + (chunkSize % 2);
  }
  if (byteRate <= 0 || dataSize <= 0) return null;
  return Math.round((dataSize / byteRate) * 1000);
}

/** Sums MPEG audio frame durations; works for CBR and VBR without a full decoder. */
export function parseMp3DurationMs(buffer: Uint8Array): number | null {
  if (buffer.length < 4) return null;
  let offset = 0;
  if (buffer.length >= 10 && ascii(buffer, 0, 3) === "ID3") {
    const size =
      ((buffer[6] & 0x7f) << 21) |
      ((buffer[7] & 0x7f) << 14) |
      ((buffer[8] & 0x7f) << 7) |
      (buffer[9] & 0x7f);
    const footer = (buffer[5] & 0x10) !== 0 ? 10 : 0;
    offset = Math.min(buffer.length, 10 + size + footer);
  }

  let frames = 0;
  let durationSec = 0;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff || (buffer[offset + 1] & 0xe0) !== 0xe0) {
      offset += 1;
      continue;
    }
    const b1 = buffer[offset + 1];
    const b2 = buffer[offset + 2];
    const versionBits = (b1 >> 3) & 0x03;
    const layerBits = (b1 >> 1) & 0x03;
    const bitrateIndex = (b2 >> 4) & 0x0f;
    const sampleRateIndex = (b2 >> 2) & 0x03;
    const padding = (b2 >> 1) & 0x01;
    if (versionBits === 1 || layerBits === 0 || bitrateIndex === 0 || bitrateIndex === 15 || sampleRateIndex === 3) {
      offset += 1;
      continue;
    }
    const mpeg1 = versionBits === 3;
    const sampleRate =
      mpeg1
        ? [44100, 48000, 32000][sampleRateIndex]
        : versionBits === 2
          ? [22050, 24000, 16000][sampleRateIndex]
          : [11025, 12000, 8000][sampleRateIndex];
    if (!sampleRate) {
      offset += 1;
      continue;
    }
    const layer = 4 - layerBits; // 1, 2, 3
    let bitrate = 0;
    let samplesPerFrame = 0;
    let frameSize = 0;
    if (layer === 1) {
      const table = mpeg1 ? MPEG1_LAYER1_BITRATES : MPEG2_LAYER1_BITRATES;
      bitrate = table[bitrateIndex] * 1000;
      samplesPerFrame = 384;
      frameSize = Math.floor((12 * bitrate) / sampleRate + padding) * 4;
    } else if (layer === 2) {
      const table = mpeg1 ? MPEG1_LAYER2_BITRATES : MPEG2_LAYER2_BITRATES;
      bitrate = table[bitrateIndex] * 1000;
      samplesPerFrame = 1152;
      frameSize = Math.floor((144 * bitrate) / sampleRate) + padding;
    } else {
      const table = mpeg1 ? MPEG1_LAYER3_BITRATES : MPEG2_LAYER3_BITRATES;
      bitrate = table[bitrateIndex] * 1000;
      samplesPerFrame = mpeg1 ? 1152 : 576;
      frameSize =
        Math.floor(((mpeg1 ? 144 : 72) * bitrate) / sampleRate) + padding;
    }
    if (bitrate <= 0 || frameSize < 4 || offset + frameSize > buffer.length) {
      offset += 1;
      continue;
    }
    durationSec += samplesPerFrame / sampleRate;
    frames += 1;
    offset += frameSize;
  }

  if (frames < 3 || durationSec <= 0) return null;
  return Math.round(durationSec * 1000);
}

export function parseAudioDurationMs(
  buffer: Uint8Array,
  urlHint?: string
): { format: AudioFormat | null; durationMs: number | null } {
  const format = detectAudioFormat(buffer, urlHint);
  if (format === "wav") {
    return { format, durationMs: parseWavDurationMs(buffer) };
  }
  if (format === "mp3") {
    return { format, durationMs: parseMp3DurationMs(buffer) };
  }
  return { format: null, durationMs: null };
}

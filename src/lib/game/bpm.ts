/**
 * Lightweight onset-based BPM detection for imported audio.
 * Splits the (downmixed) buffer into 50ms windows, finds RMS peaks,
 * and picks the dominant inter-onset interval as the beat.
 */
export function detectBpm(buffer: AudioBuffer): number {
  const sampleRate = buffer.sampleRate;
  const win = Math.floor(sampleRate * 0.05); // 50ms windows
  const chans = buffer.numberOfChannels;
  const len = buffer.length;
  const windows: number[] = [];

  for (let start = 0; start < len; start += win) {
    let sum = 0;
    let count = 0;
    for (let c = 0; c < chans; c++) {
      const data = buffer.getChannelData(c);
      for (let i = start; i < Math.min(len, start + win); i++) {
        sum += data[i] * data[i];
        count++;
      }
    }
    windows.push(Math.sqrt(sum / Math.max(1, count)));
  }

  if (windows.length < 12) return 120;

  const mean = windows.reduce((a, b) => a + b, 0) / windows.length;
  const onsets: number[] = [];
  for (let i = 2; i < windows.length - 2; i++) {
    const local = (windows[i - 2] + windows[i - 1] + windows[i + 1] + windows[i + 2]) / 4;
    if (windows[i] > mean * 1.35 && windows[i] >= local) {
      onsets.push(i * 0.05);
    }
  }

  if (onsets.length < 4) return 120;

  // histogram of inter-onset intervals (in seconds)
  const intervalHist = new Map<number, number>();
  for (let i = 1; i < onsets.length; i++) {
    const dt = onsets[i] - onsets[i - 1];
    if (dt < 0.15 || dt > 1.6) continue;
    const key = Math.round(dt * 100) / 100;
    intervalHist.set(key, (intervalHist.get(key) ?? 0) + 1);
  }
  if (!intervalHist.size) return 120;

  let bestInterval = 0;
  let bestCount = 0;
  for (const [interval, count] of intervalHist) {
    if (count > bestCount) {
      bestCount = count;
      bestInterval = interval;
    }
  }

  let bpm = Math.round(60 / bestInterval);
  // fold into the typical dance range
  while (bpm < 70) bpm *= 2;
  while (bpm > 200) bpm /= 2;
  return Math.min(200, Math.max(70, bpm));
}

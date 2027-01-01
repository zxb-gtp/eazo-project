/**
 * Onset-flux tempo & beat-phase analyzer for imported audio.
 * Replaces the old 50ms RMS window + 10ms-rounded IOI histogram (which quantized 128 BPM -> 133 BPM
 * and produced 1.336x errors on 16th-note syncopation).
 *
 * Pipeline: downmix & decimate to ~8kHz -> subband log-energy flux (2ms hop, 10ms window) ->
 * local onset peak picking with parabolic refinement -> tempo/phase grid search combining
 * quarter-beat grid support, eighth-note grid support, active-slot occupancy and musical tempo prior.
 */

export interface TempoAnalysis {
  bpm: number;
  /** Beat grid anchor in seconds relative to the analyzed audio start (can be < beat interval, >= 0). */
  phaseSec: number;
  /** 0..1 confidence score. */
  confidence: number;
  /** True when signal is silent, too short or lacks reliable rhythmic onsets. */
  estimated: boolean;
}

export interface AudioBufferLike {
  sampleRate: number;
  length: number;
  numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

type BpmSource = AudioBufferLike | Float32Array;

export function analyzeTempo(source: AudioBufferLike): TempoAnalysis;
export function analyzeTempo(samples: Float32Array, sampleRate: number): TempoAnalysis;
export function analyzeTempo(source: BpmSource, explicitSampleRate?: number): TempoAnalysis;
export function analyzeTempo(source: BpmSource, explicitSampleRate?: number): TempoAnalysis {
  const { mono, sampleRate } = extractMono(source, explicitSampleRate);
  if (sampleRate <= 0 || mono.length < sampleRate * 1.5) {
    return { bpm: 120, phaseSec: 0, confidence: 0, estimated: true };
  }

  // Decimate to ~8000 Hz with simple box average (anti-alias + speed).
  const step = Math.max(1, Math.round(sampleRate / 8000));
  const sr = sampleRate / step;
  const n = Math.floor(mono.length / step);
  const x = new Float32Array(n);
  let energySum = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    const base = i * step;
    for (let k = 0; k < step; k++) s += mono[base + k];
    x[i] = s / step;
    energySum += x[i] * x[i];
  }
  const rmsGlobal = Math.sqrt(energySum / Math.max(1, n));
  if (!Number.isFinite(rmsGlobal) || rmsGlobal < 0.001) {
    return { bpm: 120, phaseSec: 0, confidence: 0, estimated: true };
  }

  // Subband envelopes: low band (kick < 150Hz) vs residual transient band.
  const winSec = 0.01;
  const hopSec = 0.002;
  const winSamples = Math.max(4, Math.round(winSec * sr));
  const hopSamples = Math.max(1, Math.round(hopSec * sr));
  const hopActual = hopSamples / sr;
  const alphaL = 1 - Math.exp((-2 * Math.PI * 150) / sr);
  const maxFrames = Math.floor((n - winSamples) / hopSamples);
  if (maxFrames < 20) return { bpm: 120, phaseSec: 0, confidence: 0, estimated: true };

  // Precompute per-sample lowpass to avoid repeated filtering per overlapping frame.
  const lp = new Float32Array(n);
  let y = 0;
  for (let i = 0; i < n; i++) {
    y += alphaL * (x[i] - y);
    lp[i] = y;
  }

  const flux = new Float64Array(maxFrames);
  let prevLogL = 0;
  let prevLogH = 0;
  let maxFlux = 0;
  for (let f = 0; f < maxFrames; f++) {
    const start = f * hopSamples;
    let eL = 0;
    let eH = 0;
    for (let j = 0; j < winSamples; j++) {
      const lv = lp[start + j];
      const hv = x[start + j] - lv;
      eL += lv * lv;
      eH += hv * hv;
    }
    eL /= winSamples;
    eH /= winSamples;
    const logL = Math.log1p(eL * 400);
    const logH = Math.log1p(eH * 400);
    const fl = f === 0 ? 0 : Math.max(0, logL - prevLogL) * 1.0 + Math.max(0, logH - prevLogH) * 0.25;
    prevLogL = logL;
    prevLogH = logH;
    flux[f] = fl;
    if (fl > maxFlux) maxFlux = fl;
  }

  if (maxFlux < 1e-4) return { bpm: 120, phaseSec: 0, confidence: 0, estimated: true };

  // Peak picking: local max within ±30ms, above adaptive threshold.
  const localRadius = Math.max(2, Math.round(0.03 / hopActual));
  const peaks: Array<{ t: number; w: number }> = [];
  const neighborRadius = Math.max(localRadius + 1, Math.round(0.12 / hopActual));
  for (let i = 2; i < maxFrames - 2; i++) {
    const v = flux[i];
    if (v <= maxFlux * 0.08) continue;
    let isMax = true;
    for (let j = Math.max(0, i - localRadius); j <= Math.min(maxFrames - 1, i + localRadius); j++) {
      if (j !== i && flux[j] > v) {
        isMax = false;
        break;
      }
    }
    if (!isMax) continue;
    let nSum = 0;
    let nCount = 0;
    for (let j = Math.max(0, i - neighborRadius); j <= Math.min(maxFrames - 1, i + neighborRadius); j++) {
      nSum += flux[j];
      nCount++;
    }
    const meanNeighbor = nSum / Math.max(1, nCount);
    if (v < meanNeighbor * 1.35) continue;
    // Parabolic sub-bin interpolation.
    const ym = flux[i - 1];
    const yp = flux[i + 1];
    const denom = ym - 2 * v + yp;
    const offset = Math.abs(denom) > 1e-12 ? (0.5 * (ym - yp)) / denom : 0;
    // Frame index corresponds to window start; flux rise occurs within [0, winSec], offset ~0.15*winSec into window.
    const t = (i + offset) * hopActual + winSec * 0.15;
    peaks.push({ t, w: Math.sqrt(v / maxFlux) });
  }

  if (peaks.length < 4) {
    return { bpm: 120, phaseSec: 0, confidence: 0, estimated: true };
  }

  const totalW = peaks.reduce((s, p) => s + p.w, 0);
  const durationSec = n / sr;

  // Tempo & phase search.
  let bestScore = -1;
  let bestBpm = 120;
  let bestPhase = 0;
  const secondBestDistinct = 0;

  const sigma = 0.011; // 11ms Gaussian kernel width
  const invTwoSigmaSq = 1 / (2 * sigma * sigma);

  const evalCandidate = (bpm: number, phase: number): number => {
    const P = 60 / bpm;
    const H = P / 2;
    let mBeat = 0;
    let mEighth = 0;
    for (let i = 0; i < peaks.length; i++) {
      const dt = peaks[i].t - phase;
      const db = dt - Math.round(dt / P) * P;
      const de = dt - Math.round(dt / H) * H;
      mBeat += peaks[i].w * Math.exp(-db * db * invTwoSigmaSq);
      mEighth += peaks[i].w * Math.exp(-de * de * invTwoSigmaSq);
    }
    mBeat /= totalW;
    mEighth /= totalW;

    // Beat-slot occupancy: how many quarter-note slots actually contain an onset peak.
    const firstSlot = Math.ceil((peaks[0].t - phase) / P);
    const lastSlot = Math.floor((peaks[peaks.length - 1].t - phase) / P);
    const totalSlots = Math.max(1, lastSlot - firstSlot + 1);
    let occupied = 0;
    let cursor = 0;
    for (let k = firstSlot; k <= lastSlot; k++) {
      const st = phase + k * P;
      while (cursor < peaks.length && peaks[cursor].t < st - 0.03) cursor++;
      if (
        (cursor < peaks.length && Math.abs(peaks[cursor].t - st) <= 0.03) ||
        (cursor > 0 && Math.abs(peaks[cursor - 1].t - st) <= 0.03)
      ) {
        occupied++;
      }
    }
    const occupancy = occupied / totalSlots;

    // Mild musical tempo prior centered at 122 BPM (favors 128 over 64 in halftime ambiguities).
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 122) / 0.28, 2));
    const gridScore = 0.58 * mBeat + 0.42 * mEighth;
    return gridScore * (0.4 + 0.6 * occupancy) * (0.35 + 0.65 * prior);
  };

  const refinePhase = (bpm: number, approxPhase: number): { phase: number; score: number } => {
    const P = 60 / bpm;
    const H = P / 2;
    let bestResult = { phase: ((approxPhase % P) + P) % P, score: -1 };
    // Eighth-note histogram has an inherent half-period ambiguity: beats may sit at phi or phi + H.
    for (const base of [approxPhase, approxPhase + H]) {
      for (let d = -0.012; d <= 0.012001; d += 0.002) {
        const ph = base + d;
        const sc = evalCandidate(bpm, ph);
        if (sc > bestResult.score) {
          bestResult = { phase: ((ph % P) + P) % P, score: sc };
        }
      }
    }
    return bestResult;
  };

  for (let bpm = 76; bpm <= 175.001; bpm += 0.25) {
    const H = 60 / bpm / 2;
    const bins = 48;
    const hist = new Float64Array(bins);
    for (const p of peaks) {
      const r = ((p.t % H) + H) % H;
      const pos = (r / H) * bins;
      const idx = Math.floor(pos);
      hist[idx % bins] += p.w;
      hist[(idx + 1) % bins] += p.w * 0.5;
      hist[(idx - 1 + bins) % bins] += p.w * 0.5;
    }
    // Take best phase bin.
    let topBin = 0;
    for (let b = 1; b < bins; b++) if (hist[b] > hist[topBin]) topBin = b;
    const approxPhase = ((topBin + 0.5) / bins) * H;
    const refined = refinePhase(bpm, approxPhase);
    if (refined.score > bestScore) {
      bestScore = refined.score;
      bestBpm = bpm;
      bestPhase = refined.phase;
    }
  }

  // Fine search around best BPM (±1.2 BPM, step 0.05) with phase refinement.
  const coarseBest = bestBpm;
  for (let bpm = coarseBest - 1.2; bpm <= coarseBest + 1.2001; bpm += 0.05) {
    const P = 60 / bpm;
    const H = P / 2;
    // Search phases near previous best modulo P and near individual strong peaks folded into P.
    const candidates = [bestPhase];
    const ph0 = ((bestPhase % P) + P) % P;
    candidates.length = 0;
    candidates.push(ph0);
    for (let i = 0; i < peaks.length && candidates.length < 14; i += Math.max(1, Math.floor(peaks.length / 12))) {
      candidates.push(((peaks[i].t % P) + P) % P);
    if (candidates.length < 14) candidates.push((((peaks[i].t % P) + P) % P) + H);
    }
    for (const candPh of candidates) {
      for (let d = -0.008; d <= 0.008001; d += 0.002) {
        const ph = candPh + d;
        const sc = evalCandidate(bpm, ph);
        if (sc > bestScore) {
          bestScore = sc;
          bestBpm = bpm;
          bestPhase = ((ph % P) + P) % P;
        }
      }
    }
  }

  // Normalize phase to a beat interval [0, beatSec).
  const beatSec = 60 / bestBpm;
  bestPhase = ((bestPhase % beatSec) + beatSec) % beatSec;

  // Compute explanation ratio for confidence.
  let explainedW = 0;
  for (const p of peaks) {
    const dt = p.t - bestPhase;
    const de = dt - Math.round(dt / (beatSec / 2)) * (beatSec / 2);
    if (Math.abs(de) <= 0.03) explainedW += p.w;
  }
  const explainedRatio = explainedW / totalW;
  void durationSec;
  void secondBestDistinct;

  if (explainedRatio < 0.35 || bestScore < 0.18) {
    return { bpm: 120, phaseSec: 0, confidence: 0.1, estimated: true };
  }

  return {
    bpm: Math.round(bestBpm * 10) / 10,
    phaseSec: Math.round(bestPhase * 10000) / 10000,
    confidence: Math.max(0, Math.min(1, bestScore * 0.65 + explainedRatio * 0.35)),
    estimated: false,
  };
}

export function detectBpm(source: AudioBufferLike): number;
export function detectBpm(samples: Float32Array, sampleRate: number): number;
export function detectBpm(source: BpmSource, explicitSampleRate?: number): number {
  return Math.round(analyzeTempo(source, explicitSampleRate).bpm);
}

function extractMono(source: BpmSource, explicitSampleRate?: number): { mono: Float32Array; sampleRate: number } {
  if (source instanceof Float32Array) {
    return { mono: source, sampleRate: explicitSampleRate || 44100 };
  }
  const sr = source.sampleRate;
  const chans = Math.max(1, source.numberOfChannels || 1);
  const len = source.length;
  const mono = new Float32Array(len);
  for (let c = 0; c < chans; c++) {
    const data = source.getChannelData(c);
    const n = Math.min(len, data.length);
    for (let i = 0; i < n; i++) mono[i] += data[i] / chans;
  }
  return { mono, sampleRate: sr };
}

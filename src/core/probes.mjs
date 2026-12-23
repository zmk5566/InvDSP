// Universal, task-agnostic DSP acoustic probe suite for Bi-Level Neuro-Symbolic
// Audio-to-Faust inverse synthesis. Computes identical pure-DSP physical descriptors
// on ANY (dry, wet) stereo pair without task-specific heuristics or ground-truth leakage.

import {analyzeStereoBuffer} from '../runtime/faust-sandbox.mjs';

export const SR = 48000;
const EPS = 1e-12;
const round2 = x => Math.round(x * 100) / 100;
const toDb = x => (x > 1e-6 ? 20 * Math.log10(x) : -120);

export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang), wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1, curIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + half] * curRe - im[i + j + half] * curIm;
        const vIm = re[i + j + half] * curIm + im[i + j + half] * curRe;
        re[i + j] = uRe + vRe; im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe; im[i + j + half] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe; curRe = nextRe;
      }
    }
  }
}

// =========================================================================
// Multi-Resolution Stereo Log-STFT L1 Loss (dB) — Primary Objective Metric
// =========================================================================
export function precomputeStftDb(buf, sizes = [512, 2048]) {
  const n = buf.left.length;
  return sizes.map(N => {
    const hop = N >> 1;
    const half = N >> 1;
    const frames = Math.floor((n - N) / hop) + 1;
    const scale = 2.0 / N;
    const win = new Float64Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
    const re = new Float64Array(N), im = new Float64Array(N);
    const L = new Float32Array(frames * half);
    const R = new Float32Array(frames * half);
    const ltL = new Float32Array(half);
    const ltR = new Float32Array(half);
    for (const [src, dst, ltDst] of [[buf.left, L, ltL], [buf.right, R, ltR]]) {
      const powAcc = new Float64Array(half);
      for (let f = 0; f < frames; f++) {
        const pos = f * hop;
        for (let i = 0; i < N; i++) { re[i] = src[pos + i] * win[i]; im[i] = 0; }
        fft(re, im);
        const base = f * half;
        for (let k = 1; k <= half; k++) {
          const m = Math.hypot(re[k], im[k]) * scale;
          powAcc[k - 1] += m * m;
          dst[base + k - 1] = Math.max(-60, m > 1e-6 ? 20 * Math.log10(m) : -60);
        }
      }
      const inv = 1 / Math.max(1, frames);
      for (let k = 0; k < half; k++) {
        const rms = Math.sqrt(powAcc[k] * inv);
        ltDst[k] = Math.max(-60, rms > 1e-6 ? 20 * Math.log10(rms) : -60);
      }
    }
    return {N, hop, win, half, frames, L, R, ltL, ltR};
  });
}

// Single-pass fused MR-STFT + Long-Term Average Spectrum L1 (reuses 2048-pt FFT -> ~40% faster inner loop!)
export function fastMrStftAndLtSpecDb(targetSpec, cand) {
  let totalMr = 0;
  let ltSpecDb = 60;
  for (let si = 0; si < targetSpec.length; si++) {
    const {N, hop, win, half, frames, L, R, ltL, ltR} = targetSpec[si];
    const re = new Float64Array(N), im = new Float64Array(N);
    const scale = 2.0 / N;
    const isLtPass = si === targetSpec.length - 1;
    let sumAbs = 0, count = 0;
    let ltSum = 0, ltCnt = 0;
    for (const [src, tgt, tgtLt] of [[cand.left, L, ltL], [cand.right, R, ltR]]) {
      const powAcc = isLtPass ? new Float64Array(half) : null;
      for (let f = 0; f < frames; f++) {
        const pos = f * hop;
        for (let i = 0; i < N; i++) { re[i] = src[pos + i] * win[i]; im[i] = 0; }
        fft(re, im);
        const base = f * half;
        for (let k = 1; k <= half; k++) {
          const m = Math.hypot(re[k], im[k]) * scale;
          if (isLtPass) powAcc[k - 1] += m * m;
          const cDb = Math.max(-60, m > 1e-6 ? 20 * Math.log10(m) : -60);
          const tDb = tgt[base + k - 1];
          if (tDb > -52 || cDb > -52) {
            sumAbs += Math.abs(tDb - cDb);
            count++;
          }
        }
      }
      if (isLtPass) {
        const inv = 1 / Math.max(1, frames);
        for (let k = 0; k < half; k++) {
          const rms = Math.sqrt(powAcc[k] * inv);
          const cLt = Math.max(-60, rms > 1e-6 ? 20 * Math.log10(rms) : -60);
          const tLt = tgtLt[k];
          if (tLt > -52 || cLt > -52) { ltSum += Math.abs(tLt - cLt); ltCnt++; }
        }
      }
    }
    totalMr += count > 0 ? sumAbs / count : 60;
    if (isLtPass) ltSpecDb = ltCnt > 0 ? ltSum / ltCnt : 60;
  }
  return {mrStftDb: totalMr / targetSpec.length, ltSpecDb};
}

export function fastMrStftLossDb(targetSpec, cand) {
  return fastMrStftAndLtSpecDb(targetSpec, cand).mrStftDb;
}

export function mrStftLossDb(target, cand) {
  return fastMrStftLossDb(precomputeStftDb(target), cand);
}

// =========================================================================
// Phase-Invariant Secondary Metrics (for Free-Running LFO Modulation FX!)
// =========================================================================

// 1. Long-Term Average Stereo Log-Spectrum L1 Error (dB) — completely LFO-phase invariant!
export function precomputeLongTermSpecDb(buf, N = 4096) {
  const hop = N >> 1;
  const half = N >> 1;
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const re = new Float64Array(N), im = new Float64Array(N);
  const scale = 2.0 / N;
  const avg = src => {
    const acc = new Float64Array(half);
    let cnt = 0;
    for (let pos = 0; pos + N <= src.length; pos += hop) {
      for (let i = 0; i < N; i++) { re[i] = src[pos + i] * win[i]; im[i] = 0; }
      fft(re, im);
      for (let k = 1; k <= half; k++) {
        const m = Math.hypot(re[k], im[k]) * scale;
        acc[k - 1] += m * m;
      }
      cnt++;
    }
    const db = new Float32Array(half);
    const inv = 1 / Math.max(1, cnt);
    for (let k = 0; k < half; k++) {
      const rms = Math.sqrt(acc[k] * inv);
      db[k] = Math.max(-60, rms > 1e-6 ? 20 * Math.log10(rms) : -60);
    }
    return db;
  };
  return {N, half, L: avg(buf.left), R: avg(buf.right)};
}

export function fastLongTermSpecL1Db(targetLt, cand) {
  const candLt = precomputeLongTermSpecDb(cand, targetLt.N);
  let sum = 0, cnt = 0;
  for (const [tArr, cArr] of [[targetLt.L, candLt.L], [targetLt.R, candLt.R]]) {
    for (let k = 0; k < targetLt.half; k++) {
      const t = tArr[k], c = cArr[k];
      if (t > -52 || c > -52) { sum += Math.abs(t - c); cnt++; }
    }
  }
  return cnt > 0 ? sum / cnt : 60;
}

// 2. Phase-Invariant Modulation Spectrum Vector (0.5..12 Hz AM + Stereo-Side normalized envelopes)
export function computeModulationSpecVec(buf, startSec = 0.0, endSec = null) {
  const a = Math.max(0, Math.round(startSec * SR));
  const b = Math.min(buf.left.length, endSec ? Math.round(endSec * SR) : buf.left.length);
  const hop = 480; // 10 ms -> 100 Hz envelope rate
  const n = Math.floor((b - a) / hop);
  const N = 512;
  const kMin = 3; // ~0.58 Hz
  const kMax = Math.floor((12 * N) / 100); // 12 Hz
  const bins = kMax - kMin + 1;
  if (n < 32) return new Float32Array(bins * 2);

  const rmsSeries = new Float64Array(n);
  const sideSeries = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const base = a + i * hop;
    let sq = 0, sSq = 0;
    for (let j = 0; j < hop; j++) {
      const l = buf.left[base + j], r = buf.right[base + j];
      sq += 0.5 * (l * l + r * r);
      const sd = 0.5 * (l - r);
      sSq += sd * sd;
    }
    const rVal = Math.sqrt(sq / hop);
    rmsSeries[i] = rVal;
    sideSeries[i] = Math.sqrt(sSq / hop) / (rVal + 0.015);
  }
  const toSpec = series => {
    // Linear detrend + mean normalization
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) { sx += i; sy += series[i]; sxx += i * i; sxy += i * series[i]; }
    const mean = sy / n;
    const slope = (n * sxy - sx * sy) / Math.max(EPS, n * sxx - sx * sx);
    const inter = mean - slope * ((n - 1) / 2);
    const re = new Float64Array(N), im = new Float64Array(N);
    const norm = Math.max(0.02, Math.abs(mean));
    for (let i = 0; i < n && i < N; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
      re[i] = ((series[i] - (inter + slope * i)) / norm) * w;
    }
    fft(re, im);
    const out = new Float32Array(bins);
    for (let k = kMin; k <= kMax; k++) {
      out[k - kMin] = Math.hypot(re[k], im[k]) * (2.0 / n);
    }
    return out;
  };
  const am = toSpec(rmsSeries), sd = toSpec(sideSeries);
  const merged = new Float32Array(bins * 2);
  merged.set(am, 0);
  merged.set(sd, bins);
  return merged;
}

export function modulationSpecL1(targetModVec, cand, startSec = 0.0, endSec = null) {
  const cVec = computeModulationSpecVec(cand, startSec, endSec);
  let sum = 0;
  for (let i = 0; i < targetModVec.length; i++) sum += Math.abs(targetModVec[i] - cVec[i]);
  return (sum / Math.max(1, targetModVec.length)) * 100; // scaled to intuitive ~0..20 range
}

export function precomputeEvalBundle(buf, {modStartSec = 0.0, modEndSec = null} = {}) {
  const st = analyzeStereoBuffer(buf.left, buf.right, {activeEnd: buf.left.length, tailStart: Math.round(buf.left.length * 0.5)});
  return {
    mrStft: precomputeStftDb(buf),
    ltSpec: precomputeLongTermSpecDb(buf),
    modVec: computeModulationSpecVec(buf, modStartSec, modEndSec),
    modStartSec,
    modEndSec,
    stereoDiffRatio: st.stereoDiffRatio,
  };
}

export function evaluateAgainstBundle(bundle, cand) {
  const st = analyzeStereoBuffer(cand.left, cand.right, {activeEnd: cand.left.length, tailStart: Math.round(cand.left.length * 0.5)});
  if (!st.finite) {
    return {finite: false, mrStftDb: 999, ltSpecDb: 999, modErr: 999, stereoErr: 9.99, peak: 999};
  }
  const {mrStftDb, ltSpecDb} = fastMrStftAndLtSpecDb(bundle.mrStft, cand);
  return {
    finite: true,
    mrStftDb: round2(mrStftDb),
    ltSpecDb: round2(ltSpecDb),
    modErr: round2(modulationSpecL1(bundle.modVec, cand, bundle.modStartSec, bundle.modEndSec)),
    stereoErr: round2(Math.abs(st.stereoDiffRatio - bundle.stereoDiffRatio)),
    peak: st.peak,
  };
}

// =========================================================================
// Helper Signal Descriptors (all domain-general, pure DSP)
// =========================================================================
const SIX_BANDS = [
  ['30-120Hz', 30, 120],
  ['120-350Hz', 120, 350],
  ['350-900Hz', 350, 900],
  ['900-2.2kHz', 900, 2200],
  ['2.2-6kHz', 2200, 6000],
  ['6-16kHz', 6000, 16000],
];

export function measureSixBandsDb(buf, startSec, endSec) {
  const N = 4096, hop = 2048;
  const a = Math.max(0, Math.round(startSec * SR));
  const b = Math.min(buf.left.length, Math.round(endSec * SR));
  const acc = new Float64Array(SIX_BANDS.length);
  const re = new Float64Array(N), im = new Float64Array(N);
  let cnt = 0;
  for (let pos = a; pos + N <= b; pos += hop) {
    for (let i = 0; i < N; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
      re[i] = 0.5 * (buf.left[pos + i] + buf.right[pos + i]) * w;
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k <= N / 2; k++) {
      const f = (k * SR) / N;
      const p = re[k] * re[k] + im[k] * im[k];
      for (let bi = 0; bi < SIX_BANDS.length; bi++) {
        if (f >= SIX_BANDS[bi][1] && f < SIX_BANDS[bi][2]) { acc[bi] += p; break; }
      }
    }
    cnt++;
  }
  const out = {};
  for (let i = 0; i < SIX_BANDS.length; i++) {
    out[SIX_BANDS[i][0]] = round2(10 * Math.log10(acc[i] / Math.max(1, cnt) + EPS));
  }
  return out;
}

// Fine 1/3-octave peak/notch detector relative to median band gain (catches resonant peaks / phaser notches / bandpass)
function detectSpectralPeaksAndNotches(dry, wet, startSec, endSec) {
  const centers = [80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000];
  const N = 4096, hop = 2048;
  const a = Math.max(0, Math.round(startSec * SR));
  const b = Math.min(dry.left.length, Math.round(endSec * SR));
  const measure = buf => {
    const acc = new Float64Array(centers.length);
    const re = new Float64Array(N), im = new Float64Array(N);
    let cnt = 0;
    for (let pos = a; pos + N <= b; pos += hop) {
      for (let i = 0; i < N; i++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
        re[i] = 0.5 * (buf.left[pos + i] + buf.right[pos + i]) * w;
        im[i] = 0;
      }
      fft(re, im);
      for (let k = 1; k <= N / 2; k++) {
        const f = (k * SR) / N;
        const p = re[k] * re[k] + im[k] * im[k];
        for (let ci = 0; ci < centers.length; ci++) {
          if (f >= centers[ci] * 0.89 && f < centers[ci] * 1.12) acc[ci] += p;
        }
      }
      cnt++;
    }
    return acc.map(v => 10 * Math.log10(v / Math.max(1, cnt) + EPS));
  };
  const dB = measure(dry), wB = measure(wet);
  const deltas = centers.map((hz, i) => ({hz, deltaDb: round2(wB[i] - dB[i])}));
  const sorted = deltas.map(x => x.deltaDb).slice().sort((x, y) => x - y);
  const med = sorted[Math.floor(sorted.length / 2)];
  const rel = deltas.map(x => ({hz: x.hz, relDb: round2(x.deltaDb - med), absDeltaDb: x.deltaDb}));
  const maxBoost = rel.reduce((best, x) => (x.relDb > best.relDb ? x : best), rel[0]);
  const maxCut = rel.reduce((best, x) => (x.relDb < best.relDb ? x : best), rel[0]);
  return {medianGainDb: round2(med), maxBoost, maxCut};
}

// Per-channel Dry->Wet Onset Cross-Correlation Echo Tap Detector (35..750 ms)
export function detectEchoTapPeaksMs(dryChan, wetChan, {startSec = 0, endSec = 1.25, minMs = 35, maxMs = 700, maxPeaks = 4} = {}) {
  const a = Math.max(0, Math.round(startSec * SR));
  const b = Math.min(Math.min(dryChan.length, wetChan.length), Math.round(endSec * SR));
  const hop = Math.round(0.002 * SR); // 2 ms resolution
  const envLen = Math.floor((b - a) / hop);
  if (envLen < 100) return [];
  const dEnv = new Float64Array(envLen), wEnv = new Float64Array(envLen);
  for (let i = 0; i < envLen; i++) {
    let ds = 0, ws = 0;
    const base = a + i * hop;
    for (let j = 0; j < hop; j++) {
      ds += dryChan[base + j] ** 2;
      ws += wetChan[base + j] ** 2;
    }
    dEnv[i] = Math.sqrt(ds / hop);
    wEnv[i] = Math.sqrt(ws / hop);
  }
  const dOn = new Float64Array(envLen), wOn = new Float64Array(envLen);
  for (let i = 1; i < envLen; i++) {
    dOn[i] = Math.max(0, dEnv[i] - dEnv[i - 1]);
    wOn[i] = Math.max(0, wEnv[i] - wEnv[i - 1]);
  }
  let corr0 = 0;
  for (let i = 0; i < envLen; i++) corr0 += dOn[i] * wOn[i];
  const minLag = Math.round(minMs / 2);
  const maxLag = Math.min(envLen - 10, Math.round(maxMs / 2));
  const corr = new Float64Array(maxLag + 1);
  const denom = Math.max(EPS, corr0);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i + lag < envLen; i++) s += dOn[i] * wOn[i + lag];
    corr[lag] = s / denom;
  }
  const peaks = [];
  for (let lag = minLag + 2; lag <= maxLag - 2; lag++) {
    const v = corr[lag];
    if (v > 0.09 && v >= corr[lag - 1] && v >= corr[lag + 1] && v >= corr[lag - 2] && v >= corr[lag + 2]) {
      peaks.push({ms: lag * 2, strength: round2(v)});
    }
  }
  peaks.sort((x, y) => y.strength - x.strength);
  const chosen = [];
  for (const p of peaks) {
    if (chosen.every(c => Math.abs(c.ms - p.ms) >= 30)) chosen.push(p);
    if (chosen.length >= maxPeaks) break;
  }
  return chosen.sort((x, y) => x.ms - y.ms);
}

// Level-dependent dynamics & nonlinearity detector (compares quiet vs loud frames on sustained phrase)
function measureDynamicsAndNonlinearity(dry, wet, startSec, endSec) {
  const a = Math.max(0, Math.round(startSec * SR));
  const b = Math.min(dry.left.length, Math.round(endSec * SR));
  const win = 1024; // ~21 ms
  const frames = [];
  const reD = new Float64Array(win), imD = new Float64Array(win);
  const reW = new Float64Array(win), imW = new Float64Array(win);
  for (let pos = a; pos + win <= b; pos += win) {
    let dSq = 0, wSq = 0;
    for (let i = 0; i < win; i++) {
      const dm = 0.5 * (dry.left[pos + i] + dry.right[pos + i]);
      const wm = 0.5 * (wet.left[pos + i] + wet.right[pos + i]);
      dSq += dm * dm;
      wSq += wm * wm;
      const hw = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (win - 1));
      reD[i] = dm * hw; imD[i] = 0;
      reW[i] = wm * hw; imW[i] = 0;
    }
    const dRms = Math.sqrt(dSq / win);
    if (dRms < 1e-3) continue;
    const wRms = Math.sqrt(wSq / win);
    fft(reD, imD); fft(reW, imW);
    let dHi = 0, dLo = 0, wHi = 0, wLo = 0;
    for (let k = 1; k <= win / 2; k++) {
      const f = (k * SR) / win;
      const pd = reD[k] ** 2 + imD[k] ** 2;
      const pw = reW[k] ** 2 + imW[k] ** 2;
      if (f >= 80 && f < 1000) { dLo += pd; wLo += pw; }
      else if (f >= 1500 && f <= 12000) { dHi += pd; wHi += pw; }
    }
    const hiRatioDeltaDb = 10 * Math.log10((wHi + EPS) / (wLo + EPS)) - 10 * Math.log10((dHi + EPS) / (dLo + EPS));
    frames.push({dryDb: toDb(dRms), gainDb: toDb(wRms) - toDb(dRms), hiRatioDeltaDb});
  }
  if (frames.length < 8) return {dynamicCompressionDb: 0, nonlinearityHiHarmonicShiftDb: 0};
  frames.sort((x, y) => x.dryDb - y.dryDb);
  const q = Math.max(2, Math.floor(frames.length * 0.25));
  const avg = (arr, fn) => arr.reduce((s, x) => s + fn(x), 0) / arr.length;
  const quietFrames = frames.slice(0, q);
  const loudFrames = frames.slice(-q);
  const quietDryDb = avg(quietFrames, x => x.dryDb);
  const loudDryDb = avg(loudFrames, x => x.dryDb);
  const quietGainDb = avg(quietFrames, x => x.gainDb);
  const loudGainDb = avg(loudFrames, x => x.gainDb);
  const quietHiDelta = avg(quietFrames, x => x.hiRatioDeltaDb);
  const loudHiDelta = avg(loudFrames, x => x.hiRatioDeltaDb);
  return {
    dryDynamicSpanDb: round2(loudDryDb - quietDryDb),
    quietGainDb: round2(quietGainDb),
    loudGainDb: round2(loudGainDb),
    // Positive = compressor/limiter/saturator attenuates loud peaks relative to quiet passages
    dynamicCompressionDb: round2(quietGainDb - loudGainDb),
    // Positive = loud passages generate significantly more upper harmonics (>1.5 kHz) than quiet passages (distortion/fuzz/saturation)
    nonlinearityHiHarmonicShiftDb: round2(loudHiDelta - quietHiDelta),
  };
}

// LFO Modulation Rate Spectrum (0.4..12 Hz): detects Tremolo (AM), Chorus/Flanger/Phaser (side/spectral LFO)
function measureModulationSpectrum(dry, wet, startSec, endSec) {
  const a = Math.max(0, Math.round(startSec * SR));
  const b = Math.min(dry.left.length, Math.round(endSec * SR));
  const hop = 480; // 10 ms -> 100 Hz envelope sampling rate (Nyquist 50 Hz)
  const nFrames = Math.floor((b - a) / hop);
  if (nFrames < 64) return {amModDepth: 0, amPeaksHz: [], stereoSideModDepth: 0, stereoPeaksHz: []};

  const amRatio = new Float64Array(nFrames);
  const sideRatio = new Float64Array(nFrames);
  for (let i = 0; i < nFrames; i++) {
    const base = a + i * hop;
    let dSq = 0, wSq = 0, sideSq = 0;
    for (let j = 0; j < hop; j++) {
      const dl = dry.left[base + j], dr = dry.right[base + j];
      const wl = wet.left[base + j], wr = wet.right[base + j];
      dSq += 0.5 * (dl * dl + dr * dr);
      wSq += 0.5 * (wl * wl + wr * wr);
      const sd = 0.5 * (wl - wr);
      sideSq += sd * sd;
    }
    const dRms = Math.sqrt(dSq / hop);
    const wRms = Math.sqrt(wSq / hop);
    const sRms = Math.sqrt(sideSq / hop);
    amRatio[i] = wRms / (dRms + 0.015);
    sideRatio[i] = sRms / (wRms + 0.01);
  }

  const analyzeSeries = series => {
    const n = series.length;
    // Remove linear trend (prevents quiet->loud compressor gain ramps from creating false ~0.7 Hz LFO peaks!)
    let sumX = 0, sumY = 0, sumXX = 0, sumXY = 0;
    for (let i = 0; i < n; i++) {
      sumX += i; sumY += series[i]; sumXX += i * i; sumXY += i * series[i];
    }
    const mean = sumY / n;
    const slope = (n * sumXY - sumX * sumY) / Math.max(EPS, n * sumXX - sumX * sumX);
    const intercept = mean - slope * ((n - 1) / 2);

    const detrended = new Float64Array(n);
    let varSum = 0;
    for (let i = 0; i < n; i++) {
      detrended[i] = series[i] - (intercept + slope * i);
      varSum += detrended[i] * detrended[i];
    }
    const cv = Math.sqrt(varSum / n) / Math.max(0.05, Math.abs(mean));

    // Zero-padded 512-pt FFT at 100 Hz rate -> 0.195 Hz bin resolution!
    const N = 512;
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < n && i < N; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
      re[i] = detrended[i] * w;
    }
    fft(re, im);
    const mags = new Float64Array(N / 2);
    let totalPow = 0;
    for (let k = 1; k < N / 2; k++) {
      mags[k] = Math.hypot(re[k], im[k]) * (2.0 / n);
      totalPow += mags[k] * mags[k];
    }
    const peaks = [];
    for (let k = 4; k < Math.floor((12 * N) / 100); k++) {
      const hz = (k * 100) / N;
      if (hz < 0.85 || hz > 11.5) continue;
      if (mags[k] > mags[k - 1] && mags[k] >= mags[k + 1]) {
        const rel = (mags[k] * mags[k]) / Math.max(EPS, totalPow);
        if (mags[k] / Math.max(0.05, Math.abs(mean)) > 0.05 && rel > 0.08) {
          peaks.push({rateHz: round2(hz), strength: round2(mags[k] / Math.max(0.05, Math.abs(mean)))});
        }
      }
    }
    peaks.sort((x, y) => y.strength - x.strength);
    return {depthCv: round2(cv), peaks: peaks.slice(0, 2)};
  };

  const am = analyzeSeries(amRatio);
  const side = analyzeSeries(sideRatio);
  return {
    amModDepthCv: am.depthCv,
    amPeaksHz: am.peaks,
    stereoSideModDepthCv: side.depthCv,
    stereoModPeaksHz: side.peaks,
  };
}

function stereoCorrelation(buf, startSec, endSec) {
  const a = Math.max(0, Math.round(startSec * SR));
  const b = Math.min(buf.left.length, Math.round(endSec * SR));
  let ll = 0, rr = 0, lr = 0;
  for (let i = a; i < b; i++) {
    ll += buf.left[i] ** 2;
    rr += buf.right[i] ** 2;
    lr += buf.left[i] * buf.right[i];
  }
  return round2(lr / Math.sqrt(Math.max(EPS, ll * rr)));
}

// =========================================================================
// Main Public API: Universal Dry->Wet Fingerprint & Candidate->Target Residual
// =========================================================================
// Reference layout (2.8 s `ref_phrase.wav`):
//   0.00..0.45 s : punchy chord burst
//   0.45..1.25 s : silent gap (0.80 s tail window for delay/reverb!)
//   1.25..2.80 s : sustained quiet->loud musical phrase (1.55 s for dynamics, saturation, LFO modulation!)
export const REF_REGIONS = {
  burstStart: 0.0,
  burstEnd: 0.45,
  tailStart: 0.50,
  tailEnd: 1.22,
  phraseStart: 1.28,
  phraseEnd: 2.78,
};

export function extractUniversalFingerprint(dry, wet, regions = REF_REGIONS) {
  const dryStats = analyzeStereoBuffer(dry.left, dry.right, {
    activeEnd: Math.round(regions.burstEnd * SR),
    tailStart: Math.round(regions.tailStart * SR),
  });
  // Analyze tail specifically inside burst+tail window (0..1.22s) so sustained phrase doesn't pollute tail ratio!
  const tailSliceLen = Math.min(wet.left.length, Math.round(regions.tailEnd * SR));
  const wetBurstTailStats = analyzeStereoBuffer(
    wet.left.subarray(0, tailSliceLen),
    wet.right.subarray(0, tailSliceLen),
    {
      activeEnd: Math.round(regions.burstEnd * SR),
      tailStart: Math.round(regions.tailStart * SR),
    }
  );
  const dryPhraseStats = analyzeStereoBuffer(
    dry.left.subarray(Math.round(regions.phraseStart * SR), Math.round(regions.phraseEnd * SR)),
    dry.right.subarray(Math.round(regions.phraseStart * SR), Math.round(regions.phraseEnd * SR)),
    {activeEnd: Math.round((regions.phraseEnd - regions.phraseStart) * SR), tailStart: 0}
  );
  const wetPhraseStats = analyzeStereoBuffer(
    wet.left.subarray(Math.round(regions.phraseStart * SR), Math.round(regions.phraseEnd * SR)),
    wet.right.subarray(Math.round(regions.phraseStart * SR), Math.round(regions.phraseEnd * SR)),
    {activeEnd: Math.round((regions.phraseEnd - regions.phraseStart) * SR), tailStart: 0}
  );

  const dryPhraseB = measureSixBandsDb(dry, regions.phraseStart, regions.phraseEnd);
  const wetPhraseB = measureSixBandsDb(wet, regions.phraseStart, regions.phraseEnd);
  const active6BandDeltaDb = Object.fromEntries(
    Object.keys(dryPhraseB).map(k => [k, round2(wetPhraseB[k] - dryPhraseB[k])])
  );
  const tail6BandSpectrumDb = measureSixBandsDb(wet, regions.tailStart, regions.tailEnd);

  // Tail diffuseness (reverb vs discrete echo) & decay rate
  const tailEarlyL = wet.left.subarray(Math.round(0.50 * SR), Math.round(0.86 * SR));
  const tailEarlyR = wet.right.subarray(Math.round(0.50 * SR), Math.round(0.86 * SR));
  const tailLateL = wet.left.subarray(Math.round(0.86 * SR), Math.round(1.22 * SR));
  const tailLateR = wet.right.subarray(Math.round(0.86 * SR), Math.round(1.22 * SR));
  const tailEarlySt = analyzeStereoBuffer(tailEarlyL, tailEarlyR, {activeEnd: tailEarlyL.length, tailStart: 0});
  const tailLateSt = analyzeStereoBuffer(tailLateL, tailLateR, {activeEnd: tailLateL.length, tailStart: 0});

  const hasTail = wetBurstTailStats.tailEnergyRatioDb > -45;
  return {
    overall: {
      dryActiveRmsDbFS: dryStats.activeRmsDbFS,
      wetActiveRmsDbFS: wetBurstTailStats.activeRmsDbFS,
      dryCrestFactorDb: dryStats.crestFactorDb,
      wetCrestFactorDb: wetBurstTailStats.crestFactorDb,
      dryCentroidHz: dryStats.spectralCentroidHz,
      wetCentroidHz: wetBurstTailStats.spectralCentroidHz,
      dryPhraseStereoDiff: dryPhraseStats.stereoDiffRatio,
      wetPhraseStereoDiff: wetPhraseStats.stereoDiffRatio,
      dryPhraseLRCorr: stereoCorrelation(dry, regions.phraseStart, regions.phraseEnd),
      wetPhraseLRCorr: stereoCorrelation(wet, regions.phraseStart, regions.phraseEnd),
    },
    spectralTransfer: {
      active6BandDeltaDb_wetMinusDry: active6BandDeltaDb,
      thirdOctavePeaksAndNotches: detectSpectralPeaksAndNotches(dry, wet, regions.phraseStart, regions.phraseEnd),
    },
    dynamicsAndNonlinearity: measureDynamicsAndNonlinearity(dry, wet, regions.phraseStart, regions.phraseEnd),
    modulationLfo: measureModulationSpectrum(dry, wet, regions.phraseStart, regions.phraseEnd),
    timeAndSpaceTail: {
      hasAudibleTail: hasTail,
      tailEnergyRatioDb: wetBurstTailStats.tailEnergyRatioDb,
      tailStereoDiff: hasTail ? wetBurstTailStats.stereoDiffRatio : 0,
      tailEarlyRmsDb: tailEarlySt.rmsDbFS,
      tailLateRmsDb: tailLateSt.rmsDbFS,
      tailDecayDbPerSec: hasTail ? round2((tailEarlySt.rmsDbFS - tailLateSt.rmsDbFS) / 0.36) : 0,
      tailCrestFactorDb: hasTail ? tailEarlySt.crestFactorDb : 0,
      tail6BandSpectrumDb: hasTail ? tail6BandSpectrumDb : null,
      echoTapsL_ms: hasTail ? detectEchoTapPeaksMs(dry.left, wet.left, {startSec: 0, endSec: regions.tailEnd}) : [],
      echoTapsR_ms: hasTail ? detectEchoTapPeaksMs(dry.right, wet.right, {startSec: 0, endSec: regions.tailEnd}) : [],
    },
  };
}

export function extractResidualDiagnostics(dry, target, cand, targetFp, regions = REF_REGIONS) {
  const candFp = extractUniversalFingerprint(dry, cand, regions);
  const tgtPhraseB = measureSixBandsDb(target, regions.phraseStart, regions.phraseEnd);
  const cndPhraseB = measureSixBandsDb(cand, regions.phraseStart, regions.phraseEnd);
  const tgtTailB = measureSixBandsDb(target, regions.tailStart, regions.tailEnd);
  const cndTailB = measureSixBandsDb(cand, regions.tailStart, regions.tailEnd);

  return {
    overallDiff: {
      rmsErrDb: round2(candFp.overall.wetActiveRmsDbFS - targetFp.overall.wetActiveRmsDbFS),
      crestErrDb: round2(candFp.overall.wetCrestFactorDb - targetFp.overall.wetCrestFactorDb),
      centroidErrHz: round2(candFp.overall.wetCentroidHz - targetFp.overall.wetCentroidHz),
      stereoDiffCandVsTarget: [candFp.overall.wetPhraseStereoDiff, targetFp.overall.wetPhraseStereoDiff],
      lrCorrCandVsTarget: [candFp.overall.wetPhraseLRCorr, targetFp.overall.wetPhraseLRCorr],
    },
    phrase6BandResidualDb_candMinusTarget: Object.fromEntries(
      Object.keys(tgtPhraseB).map(k => [k, round2(cndPhraseB[k] - tgtPhraseB[k])])
    ),
    tail6BandResidualDb_candMinusTarget: Object.fromEntries(
      Object.keys(tgtTailB).map(k => [k, round2(cndTailB[k] - tgtTailB[k])])
    ),
    dynamicsCandVsTarget: {
      compressionDb: [candFp.dynamicsAndNonlinearity.dynamicCompressionDb, targetFp.dynamicsAndNonlinearity.dynamicCompressionDb],
      nonlinearityHiShiftDb: [candFp.dynamicsAndNonlinearity.nonlinearityHiHarmonicShiftDb, targetFp.dynamicsAndNonlinearity.nonlinearityHiHarmonicShiftDb],
    },
    modulationCandVsTarget: {
      amDepthCv: [candFp.modulationLfo.amModDepthCv, targetFp.modulationLfo.amModDepthCv],
      amPeaks: {cand: candFp.modulationLfo.amPeaksHz, target: targetFp.modulationLfo.amPeaksHz},
      stereoSideModCv: [candFp.modulationLfo.stereoSideModDepthCv, targetFp.modulationLfo.stereoSideModDepthCv],
      stereoPeaks: {cand: candFp.modulationLfo.stereoModPeaksHz, target: targetFp.modulationLfo.stereoModPeaksHz},
    },
    tailAndTapsCandVsTarget: {
      tailRatioDb: [candFp.timeAndSpaceTail.tailEnergyRatioDb, targetFp.timeAndSpaceTail.tailEnergyRatioDb],
      tailDecayDbPerSec: [candFp.timeAndSpaceTail.tailDecayDbPerSec, targetFp.timeAndSpaceTail.tailDecayDbPerSec],
      tapsL: {cand: candFp.timeAndSpaceTail.echoTapsL_ms, target: targetFp.timeAndSpaceTail.echoTapsL_ms},
      tapsR: {cand: candFp.timeAndSpaceTail.echoTapsR_ms, target: targetFp.timeAndSpaceTail.echoTapsR_ms},
    },
  };
}

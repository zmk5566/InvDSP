// Strictly independent evaluation metrics NEVER used inside the inner optimizer loss L_inner:
//   1. logMelL1Db    : 64-band triangular Mel-spectrogram L1 (dB) on 1024-pt STFT (perceptual Mel scale)
//   2. mfccL2        : 13-dim MFCC (c1..c13) Euclidean cepstral distance (timbral envelope)
//   3. envRmsL1Db    : Time-domain 20ms frame RMS loudness envelope L1 (dB)
//   4. dynRangeErrDb : |DR_cand - DR_tgt| where DR = P90 - P10 of active 20ms frame RMS (dB)
//   5. stereoCorrErr : |PearsonCorr(L,R)_cand - PearsonCorr(L,R)_tgt| on TRUE-STEREO (L != R) music
import {
  analyzeStereoBuffer,
  renderCandidateOnStem,
} from '../runtime/faust-sandbox.mjs';
import {read16BitStereoWav} from '../runtime/faust-sandbox.mjs';
import {SR, fft, precomputeEvalBundle, evaluateAgainstBundle} from './probes.mjs';

const EPS = 1e-12;
const round2 = x => Math.round(x * 100) / 100;
const round3 = x => Math.round(x * 1000) / 1000;

export const DISJOINT_STEREO_NAMES = [
  'heldout_traverse.wav',
  'heldout_acousmatic.wav',
  'heldout_plaza.wav',
  'heldout_trance.wav',
];

let cachedDisjointStems = null;
export function getDisjointStereoStems() {
  if (cachedDisjointStems) return cachedDisjointStems;
  cachedDisjointStems = DISJOINT_STEREO_NAMES.map(name => ({
    name,
    ...read16BitStereoWav(name),
  }));
  return cachedDisjointStems;
}

// Precompute 64-band triangular Mel filterbank on N=1024 FFT (40..16000 Hz) + DCT-II matrix for MFCC c1..c13
const MEL_N = 1024;
const MEL_HOP = 512;
const MEL_HALF = MEL_N >> 1;
const N_MELS = 64;
const N_MFCC = 13;

const hzToMel = f => 2595 * Math.log10(1 + f / 700);
const melToHz = m => 700 * (Math.pow(10, m / 2595) - 1);

const MEL_WIN = (() => {
  const w = new Float64Array(MEL_N);
  for (let i = 0; i < MEL_N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (MEL_N - 1));
  return w;
})();

const MEL_FILTERS = (() => {
  const mMin = hzToMel(40), mMax = hzToMel(16000);
  const pts = [];
  for (let i = 0; i < N_MELS + 2; i++) {
    const hz = melToHz(mMin + ((mMax - mMin) * i) / (N_MELS + 1));
    pts.push((hz * MEL_N) / SR);
  }
  const filters = [];
  for (let m = 0; m < N_MELS; m++) {
    const fL = pts[m], fC = pts[m + 1], fR = pts[m + 2];
    const bins = [];
    for (let k = Math.max(1, Math.floor(fL)); k <= Math.min(MEL_HALF, Math.ceil(fR)); k++) {
      let w = 0;
      if (k >= fL && k <= fC) w = (k - fL) / Math.max(1e-6, fC - fL);
      else if (k > fC && k <= fR) w = (fR - k) / Math.max(1e-6, fR - fC);
      if (w > 0) bins.push([k, w]);
    }
    const wSum = bins.reduce((s, x) => s + x[1], 0) || 1;
    filters.push(bins.map(([k, w]) => [k, w / wSum]));
  }
  return filters;
})();

const DCT_MAT = (() => {
  const mat = [];
  const scale = Math.sqrt(2 / N_MELS);
  for (let c = 1; c <= N_MFCC; c++) {
    const row = new Float64Array(N_MELS);
    for (let m = 0; m < N_MELS; m++) {
      row[m] = scale * Math.cos((Math.PI * c * (m + 0.5)) / N_MELS);
    }
    mat.push(row);
  }
  return mat;
})();

function extractIndependentFeatures(buf) {
  const n = buf.left.length;
  const frames = Math.floor((n - MEL_N) / MEL_HOP) + 1;
  const re = new Float64Array(MEL_N), im = new Float64Array(MEL_N);
  const scale = 2.0 / MEL_N;

  // 1 & 2. Stereo Log-Mel spectrogram & MFCC (c1..c13)
  const melL = new Float32Array(frames * N_MELS);
  const melR = new Float32Array(frames * N_MELS);
  const mfccL = new Float32Array(frames * N_MFCC);
  const mfccR = new Float32Array(frames * N_MFCC);

  for (const [src, melDst, mfccDst] of [[buf.left, melL, mfccL], [buf.right, melR, mfccR]]) {
    const pow = new Float64Array(MEL_HALF + 1);
    for (let f = 0; f < frames; f++) {
      const pos = f * MEL_HOP;
      for (let i = 0; i < MEL_N; i++) { re[i] = src[pos + i] * MEL_WIN[i]; im[i] = 0; }
      fft(re, im);
      for (let k = 1; k <= MEL_HALF; k++) {
        const mag = Math.hypot(re[k], im[k]) * scale;
        pow[k] = mag * mag;
      }
      const mBase = f * N_MELS;
      for (let m = 0; m < N_MELS; m++) {
        let e = 0;
        for (const [k, w] of MEL_FILTERS[m]) e += pow[k] * w;
        const db = Math.max(-65, e > 1e-12 ? 10 * Math.log10(e) : -65);
        melDst[mBase + m] = db;
      }
      const cBase = f * N_MFCC;
      for (let c = 0; c < N_MFCC; c++) {
        let s = 0;
        const row = DCT_MAT[c];
        for (let m = 0; m < N_MELS; m++) s += row[m] * melDst[mBase + m];
        mfccDst[cBase + c] = s;
      }
    }
  }

  // 3 & 4. Time-domain 20ms frame RMS envelope (dB) + Dynamic Range (P90 - P10)
  const envWin = Math.round(0.02 * SR); // 960 samples
  const envFrames = Math.floor(n / envWin);
  const envDb = new Float32Array(envFrames);
  const activeVals = [];
  for (let f = 0; f < envFrames; f++) {
    const base = f * envWin;
    let sq = 0;
    for (let i = 0; i < envWin; i++) {
      const l = buf.left[base + i], r = buf.right[base + i];
      sq += 0.5 * (l * l + r * r);
    }
    const rms = Math.sqrt(sq / envWin);
    const db = Math.max(-65, rms > 1e-6 ? 20 * Math.log10(rms) : -65);
    envDb[f] = db;
    if (db > -55) activeVals.push(db);
  }
  activeVals.sort((a, b) => a - b);
  const dynRangeDb = activeVals.length >= 10
    ? activeVals[Math.floor(activeVals.length * 0.90)] - activeVals[Math.floor(activeVals.length * 0.10)]
    : 0;

  // 5. True-Stereo L-R Pearson Correlation
  let ll = 0, rr = 0, lr = 0;
  for (let i = 0; i < n; i++) {
    ll += buf.left[i] ** 2;
    rr += buf.right[i] ** 2;
    lr += buf.left[i] * buf.right[i];
  }
  const lrCorr = lr / Math.sqrt(Math.max(EPS, ll * rr));

  return {frames, melL, melR, mfccL, mfccR, envDb, dynRangeDb, lrCorr};
}

export function precomputeDisjointTargetBundles(targetRenderedArray) {
  return targetRenderedArray.map(wet => ({
    coreBundle: precomputeEvalBundle(wet),
    indep: extractIndependentFeatures(wet),
  }));
}

export function scoreOnDisjointTarget(targetBundle, candBuf) {
  const st = analyzeStereoBuffer(candBuf.left, candBuf.right, {activeEnd: candBuf.left.length, tailStart: Math.round(candBuf.left.length * 0.5)});
  if (!st.finite) {
    return {
      finite: false,
      mrStftDb: 999, ltSpecDb: 999, modErr: 999, stereoErr: 9.99,
      logMelL1Db: 999, mfccL2: 999, envRmsL1Db: 999, dynRangeErrDb: 99, stereoCorrErr: 2.0,
    };
  }
  const core = evaluateAgainstBundle(targetBundle.coreBundle, candBuf);
  const c = extractIndependentFeatures(candBuf);
  const t = targetBundle.indep;

  // Log-Mel L1 (dB) over active time-mel bins (> -58 dB in either target or cand)
  let melSum = 0, melCnt = 0;
  for (const [ta, ca] of [[t.melL, c.melL], [t.melR, c.melR]]) {
    for (let i = 0; i < ta.length; i++) {
      if (ta[i] > -58 || ca[i] > -58) { melSum += Math.abs(ta[i] - ca[i]); melCnt++; }
    }
  }
  const logMelL1Db = melCnt > 0 ? melSum / melCnt : 65;

  // Frame-averaged MFCC L2 distance (c1..c13)
  let mfccSum = 0;
  const fCnt = Math.min(t.frames, c.frames);
  for (const [ta, ca] of [[t.mfccL, c.mfccL], [t.mfccR, c.mfccR]]) {
    for (let f = 0; f < fCnt; f++) {
      let sq = 0;
      const base = f * N_MFCC;
      for (let k = 0; k < N_MFCC; k++) { const d = ta[base + k] - ca[base + k]; sq += d * d; }
      mfccSum += Math.sqrt(sq);
    }
  }
  const mfccL2 = fCnt > 0 ? mfccSum / (2 * fCnt) : 99;

  // Time-domain 20ms RMS envelope L1 (dB)
  let envSum = 0, envCnt = 0;
  const eLen = Math.min(t.envDb.length, c.envDb.length);
  for (let i = 0; i < eLen; i++) {
    if (t.envDb[i] > -58 || c.envDb[i] > -58) { envSum += Math.abs(t.envDb[i] - c.envDb[i]); envCnt++; }
  }
  const envRmsL1Db = envCnt > 0 ? envSum / envCnt : 65;

  return {
    finite: true,
    mrStftDb: core.mrStftDb,
    ltSpecDb: core.ltSpecDb,
    modErr: core.modErr,
    stereoErr: core.stereoErr,
    logMelL1Db: round2(logMelL1Db),
    mfccL2: round2(mfccL2),
    envRmsL1Db: round2(envRmsL1Db),
    dynRangeErrDb: round2(Math.abs(c.dynRangeDb - t.dynRangeDb)),
    stereoCorrErr: round3(Math.abs(c.lrCorr - t.lrCorr)),
  };
}

// Render any target definition across all 4 disjoint true-stereo stems
const disjointTargetCache = new Map();
export async function getDisjointTargetBundles(taskDef) {
  if (disjointTargetCache.has(taskDef.id)) return disjointTargetCache.get(taskDef.id);
  const stems = getDisjointStereoStems();
  const rendered = [];
  for (const s of stems) {
    const wet = taskDef.isBlackboxNonFaust
      ? taskDef.jsProcessor(s)
      : await renderCandidateOnStem({code: taskDef.faustCode, mode: 'effect', left: s.left, right: s.right, durationSec: s.left.length / SR});
    rendered.push(wet);
  }
  const bundles = precomputeDisjointTargetBundles(rendered);
  disjointTargetCache.set(taskDef.id, bundles);
  return bundles;
}

// Evaluate a candidate Faust .dsp string across all 4 genuinely disjoint true-stereo held-out stems
export async function evaluateCodeOnDisjointStereo(code, taskDef) {
  const stems = getDisjointStereoStems();
  const targetBundles = await getDisjointTargetBundles(taskDef);
  const perStem = [];
  try {
    for (let i = 0; i < stems.length; i++) {
      const s = stems[i];
      const cand = await renderCandidateOnStem({
        code, mode: 'effect', left: s.left, right: s.right, durationSec: s.left.length / SR,
      });
      perStem.push({stem: s.name, ...scoreOnDisjointTarget(targetBundles[i], cand)});
    }
  } catch (err) {
    return {compiled: false, finite: false, error: String(err.message || err)};
  }
  if (perStem.some(x => !x.finite)) {
    return {compiled: true, finite: false, perStem};
  }
  const avg = key => round2(perStem.reduce((s, x) => s + x[key], 0) / perStem.length);
  const avg3 = key => round3(perStem.reduce((s, x) => s + x[key], 0) / perStem.length);
  return {
    compiled: true,
    finite: true,
    mean: {
      mrStftDb: avg('mrStftDb'),
      ltSpecDb: avg('ltSpecDb'),
      modErr: avg('modErr'),
      stereoErr: avg('stereoErr'),
      logMelL1Db: avg('logMelL1Db'),
      mfccL2: avg('mfccL2'),
      envRmsL1Db: avg('envRmsL1Db'),
      dynRangeErrDb: avg('dynRangeErrDb'),
      stereoCorrErr: avg3('stereoCorrErr'),
    },
    perStem,
  };
}

// Single-pair convenience wrapper computing all 5 strictly unoptimized metrics + MR-STFT/LT-Spec
export function computeIndependentMetrics(targetAudio, candAudio) {
  const bundle = precomputeDisjointTargetBundles([targetAudio])[0];
  return scoreOnDisjointTarget(bundle, candAudio);
}

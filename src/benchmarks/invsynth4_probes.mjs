// Compact General-Purpose Synth Acoustic Probe Suite + Headless Instrument Optimizer
// Extracts per-note ADSR envelope timings, attack-to-sustain spectral centroid sweep,
// harmonic partial profile (H1..H6 + odd/even + inharmonic ratio), and stereo imaging.
import {performance} from 'node:perf_hooks';
import {
  sandboxPool,
  analyzeStereoBuffer,
  renderCandidateOnStem,
} from '../runtime/faust-sandbox.mjs';
import {SR, fft, precomputeEvalBundle, evaluateAgainstBundle} from '../core/probes.mjs';
import {patchFaustSliderInits} from '../core/optimizer.mjs';
import {precomputeDisjointTargetBundles, scoreOnDisjointTarget} from '../core/metrics.mjs';
import {MIDI_FIT_A} from './invsynth4_tasks.mjs';

const EPS = 1e-12;
const round2 = x => Math.round(x * 100) / 100;
const round3 = x => Math.round(x * 1000) / 1000;
const toDb = x => (x > 1e-6 ? 20 * Math.log10(x) : -120);

function segRmsDb(buf, t0, t1) {
  const a = Math.max(0, Math.round(t0 * SR));
  const b = Math.min(buf.left.length, Math.round(t1 * SR));
  let sq = 0;
  for (let i = a; i < b; i++) sq += 0.5 * (buf.left[i] ** 2 + buf.right[i] ** 2);
  return round2(toDb(Math.sqrt(sq / Math.max(1, b - a))));
}

function segCentroidHz(buf, t0, t1) {
  const N = 2048, hop = 1024;
  const a = Math.max(0, Math.round(t0 * SR));
  const b = Math.min(buf.left.length, Math.round(t1 * SR));
  const re = new Float64Array(N), im = new Float64Array(N);
  let wSum = 0, pSum = 0;
  for (let pos = a; pos + N <= b; pos += hop) {
    for (let i = 0; i < N; i++) {
      re[i] = 0.5 * (buf.left[pos + i] + buf.right[pos + i]) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k <= N / 2; k++) {
      const p = re[k] ** 2 + im[k] ** 2;
      wSum += ((k * SR) / N) * p;
      pSum += p;
    }
  }
  return round2(pSum > EPS ? wSum / pSum : 0);
}

// Measure time from note-on until 10ms RMS reaches 90% of peak (distinguishes plucks/percussive <15ms from slow pads >100ms!)
function attackTimeMs(buf, onSec, maxWinSec = 0.40) {
  const step = Math.round(0.005 * SR); // 5 ms
  const nSteps = Math.floor(maxWinSec / 0.005);
  const start = Math.round(onSec * SR);
  const vals = [];
  let pk = 0;
  for (let s = 0; s < nSteps; s++) {
    let sq = 0;
    const base = start + s * step;
    for (let i = 0; i < step && base + i < buf.left.length; i++) {
      sq += 0.5 * (buf.left[base + i] ** 2 + buf.right[base + i] ** 2);
    }
    const r = Math.sqrt(sq / step);
    vals.push(r);
    if (r > pk) pk = r;
  }
  if (pk < 1e-5) return 0;
  for (let s = 0; s < vals.length; s++) {
    if (vals[s] >= 0.85 * pk) return round2((s + 1) * 5);
  }
  return round2(maxWinSec * 1000);
}

// Measure harmonic partial strengths H1..H6 (dB rel H1) & inharmonic energy ratio on A4 = 440 Hz
function harmonicProfile(buf, f0, startSec, durSec = 0.25) {
  const N = 8192;
  const start = Math.round(startSec * SR);
  if (start + N > buf.left.length) return {};
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    re[i] = 0.5 * (buf.left[start + i] + buf.right[start + i]) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
  }
  fft(re, im);
  const binPow = freq => {
    const c = Math.round((freq * N) / SR);
    let s = 0;
    for (let k = Math.max(1, c - 3); k <= Math.min(N / 2, c + 3); k++) s += re[k] ** 2 + im[k] ** 2;
    return s;
  };
  let totalPow = 0;
  for (let k = 1; k <= N / 2; k++) totalPow += re[k] ** 2 + im[k] ** 2;
  const h = [];
  let harmSum = 0;
  for (let m = 1; m <= 6; m++) {
    const p = binPow(f0 * m);
    h.push(p);
    harmSum += p;
  }
  const h1 = Math.max(EPS, h[0]);
  const relDb = {};
  for (let m = 1; m <= 6; m++) relDb[`H${m}`] = round2(10 * Math.log10(Math.max(EPS, h[m - 1]) / h1));
  const evenPow = h[1] + h[3] + h[5];
  const oddUpperPow = h[2] + h[4];
  const nonHarmPow = Math.max(0, totalPow - harmSum);
  return {
    harmonicsRelH1Db: relDb,
    evenVsOddUpperDb: round2(10 * Math.log10((evenPow + EPS) / (oddUpperPow + EPS))),
    inharmonicOrUpperRatioDb: round2(10 * Math.log10((nonHarmPow + EPS) / (harmSum + EPS))),
  };
}

function lrCorr(buf) {
  let ll = 0, rr = 0, lr = 0;
  for (let i = 0; i < buf.left.length; i++) {
    ll += buf.left[i] ** 2; rr += buf.right[i] ** 2; lr += buf.left[i] * buf.right[i];
  }
  return round3(lr / Math.sqrt(Math.max(EPS, ll * rr)));
}

export function extractSynthFingerprint(audio, midiSpec = MIDI_FIT_A) {
  const st = analyzeStereoBuffer(audio.left, audio.right, {activeEnd: audio.left.length, tailStart: Math.round(audio.left.length * 0.5)});
  const perNote = {};
  for (const n of midiSpec.notes) {
    const attMs = attackTimeMs(audio, n.on, 0.35);
    const earlyRms = segRmsDb(audio, n.on + 0.01, n.on + 0.12);
    const midRms = segRmsDb(audio, n.on + 0.18, n.on + 0.36);
    const lateRms = segRmsDb(audio, n.off - 0.14, n.off);
    const relRms = segRmsDb(audio, n.off + 0.04, n.off + 0.16);
    const attCent = segCentroidHz(audio, n.on + 0.01, n.on + 0.14);
    const susCent = segCentroidHz(audio, n.on + 0.25, n.off);
    perNote[n.name] = {
      hz: round2(n.hz),
      attackTimeMs: attMs,
      earlyRmsDb: earlyRms,
      midRmsDb: midRms,
      lateRmsDb: lateRms,
      sustainDropDb: round2(earlyRms - lateRms),
      releaseAfterOffRmsDb: relRms,
      attackCentroidHz: attCent,
      sustainCentroidHz: susCent,
      brightnessSweepHz: round2(attCent - susCent),
    };
  }
  const a4 = midiSpec.notes[1]; // A4 = 440 Hz
  return {
    midiNoteSchedule: midiSpec.notes.map(n => `${n.name}(${round2(n.hz)}Hz, vel=${n.vel}, ${n.on}-${n.off}s)`),
    overall: {
      rmsDbFS: st.rmsDbFS,
      peak: st.peak,
      crestFactorDb: st.crestFactorDb,
      stereoDiffRatio: st.stereoDiffRatio,
      lrCorr: lrCorr(audio),
    },
    perNoteEnvelopeAndTimbre: perNote,
    a4AttackHarmonics: harmonicProfile(audio, a4.hz, a4.on + 0.02, 0.20),
    a4SustainHarmonics: harmonicProfile(audio, a4.hz, a4.on + 0.28, 0.25),
  };
}

// =========================================================================
// Inner C++ Engine Black-Box Slider Optimizer for Polyphonic Instruments
// (Skips MIDI voice controls `freq`, `gain`, `gate` — optimizes ONLY timbre/ADSR/FX hsliders!)
// =========================================================================
const MIDI_RESERVED = new Set(['freq', 'gain', 'gate']);
const isLog = p => p.min > 0 && p.max / p.min >= 10 && /hz|freq|cut|damp|lp|hp|time|ms|att|dec|rel|rate|q\b/i.test(`${p.label} ${p.address}`);
const n2v = (p, u) => { const c = Math.max(0, Math.min(1, u)); return isLog(p) ? p.min * Math.pow(p.max / p.min, c) : p.min + c * (p.max - p.min); };
const v2n = (p, v) => { const c = Math.max(p.min, Math.min(p.max, v)); return p.max <= p.min ? 0 : (isLog(p) ? Math.log(c / p.min) / Math.log(p.max / p.min) : (c - p.min) / (p.max - p.min)); };

export async function optimizeSynthSliders(code, targetAudio, {midiSpec = MIDI_FIT_A, budget = 160, evalBundle = null} = {}) {
  const bundle = evalBundle || precomputeEvalBundle(targetAudio);
  const totalFrames = Math.round(midiSpec.durationSec * SR);
  const t0 = performance.now();

  return sandboxPool.run(async engine => {
    const loadRes = await engine.request({
      op: 'load',
      racks: [{instrument: code, effects: [], gain: 1, pan: 0}],
    });
    const allParams = (loadRes.parameters?.[0] ?? []).filter(p => p.device === 'instrument' || p.device === 'synth' || !p.device || p.device !== 'mixer');
    // Filter out MIDI voice allocator controls (freq, gain, gate) so only synthesis/timbre hsliders are optimized!
    const params = allParams.filter(p => {
      const base = (p.label || '').split('/').pop().replace(/\s*\[[^\]]*\]/g, '').trim().toLowerCase();
      return !MIDI_RESERVED.has(base) && Number.isFinite(p.min) && Number.isFinite(p.max) && p.max > p.min;
    });

    const renderWithVals = async vals => {
      const paramEvents = params.map((p, i) => ({
        time: 0, track: 0, device: p.device, address: p.address, value: vals[i],
      }));
      for (let i = 0; i < params.length; i++) {
        await engine.request({op: 'setParam', track: 0, device: params[i].device, address: params[i].address, value: vals[i]});
      }
      await engine.request({
        op: 'play',
        events: [...paramEvents, ...midiSpec.events],
        position: 0,
        end: midiSpec.durationSec,
      });
      const left = new Float32Array(totalFrames), right = new Float32Array(totalFrames);
      for (let off = 0; off < totalFrames; off += 16384) {
        const n = Math.min(16384, totalFrames - off);
        const out = await engine.request({op: 'render', frames: n});
        for (let i = 0; i < n; i++) { left[off + i] = out.left[i]; right[off + i] = out.right[i]; }
      }
      const st = analyzeStereoBuffer(left, right, {activeEnd: totalFrames, tailStart: Math.round(totalFrames * 0.5)});
      if (!st.finite || st.peak > 5.0 || st.rmsDbFS < -65) {
        return {loss: 999, mrStftDb: 999, left, right, vals, finite: st.finite};
      }
      const m = evaluateAgainstBundle(bundle, {left, right});
      return {loss: m.mrStftDb + 0.45 * m.ltSpecDb + 0.25 * m.modErr, mrStftDb: m.mrStftDb, left, right, vals, finite: true};
    };

    if (params.length === 0) {
      const r0 = await renderWithVals([]);
      return {
        initLoss: round2(r0.mrStftDb), bestLoss: round2(r0.mrStftDb), evals: 1,
        optMs: Math.round(performance.now() - t0), params: [], bestVals: [],
        bestAudio: {left: r0.left, right: r0.right}, sliderSummary: [], patchedCode: code,
      };
    }

    let evals = 0;
    const evalU = async uVec => { evals++; return renderWithVals(params.map((p, i) => n2v(p, uVec[i]))); };
    let seed = 0x5eed4321;
    const rand = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 0x100000000; };
    const randn = () => Math.sqrt(-2 * Math.log(Math.max(1e-9, rand()))) * Math.cos(2 * Math.PI * rand());

    let bestU = params.map(p => v2n(p, p.init));
    let best = await evalU(bestU);
    const initLoss = best.mrStftDb;

    const coordBudget = Math.floor(budget * 0.60);
    for (const step of [0.28, 0.14, 0.06, 0.025]) {
      if (evals >= coordBudget) break;
      let imp = false;
      for (let d = 0; d < params.length && evals < coordBudget; d++) {
        for (const dir of [+1, -1]) {
          if (evals >= coordBudget) break;
          const cu = bestU.slice();
          const nxt = Math.max(0, Math.min(1, cu[d] + dir * step));
          if (Math.abs(nxt - cu[d]) < 1e-6) continue;
          cu[d] = nxt;
          const r = await evalU(cu);
          if (r.loss < best.loss - 1e-4) { best = r; bestU = cu; imp = true; break; }
        }
      }
      if (!imp && step <= 0.06) break;
    }

    let sigma = 0.12, succ = 0, win = 0, iter = 0;
    while (evals < budget) {
      iter++;
      const cu = bestU.slice();
      if (params.length > 4 && iter % 3 !== 0) {
        const k = Math.min(params.length, 2 + (iter % 2));
        for (let j = 0; j < k; j++) {
          const idx = Math.floor(rand() * params.length);
          cu[idx] = Math.max(0, Math.min(1, cu[idx] + randn() * sigma * 1.3));
        }
      } else {
        for (let i = 0; i < params.length; i++) cu[i] = Math.max(0, Math.min(1, cu[i] + randn() * sigma));
      }
      const r = await evalU(cu); win++;
      if (r.loss < best.loss - 1e-4) { best = r; bestU = cu; succ++; }
      if (win >= 10) { sigma = succ / win > 0.2 ? Math.min(0.26, sigma * 1.25) : Math.max(0.012, sigma * 0.78); succ = 0; win = 0; }
    }

    const sliderSummary = params.map((p, i) => ({
      label: p.label,
      init: round2(p.init),
      optimized: Number(best.vals[i].toPrecision(4)),
      min: round2(p.min),
      max: round2(p.max),
      boundStatus: bestU[i] <= 0.02 ? 'HIT_MIN' : bestU[i] >= 0.98 ? 'HIT_MAX' : 'interior',
    }));

    return {
      initLoss: round2(initLoss),
      bestLoss: round2(best.mrStftDb),
      evals,
      optMs: Math.round(performance.now() - t0),
      params,
      bestVals: best.vals,
      bestAudio: {left: best.left, right: best.right},
      sliderSummary,
      patchedCode: patchFaustSliderInits(code, params, best.vals),
    };
  });
}

// Evaluate a standalone polyphonic synth .dsp on BOTH unseen MIDI held-out sequences (melody + chords)
// using the exact same core + 5 unoptimized independent metrics!
export async function evaluateSynthOnHeldOutMidi(code, taskRendered) {
  const bundles = precomputeDisjointTargetBundles(taskRendered.heldOut.map(h => h.audio));
  const perSeq = [];
  try {
    for (let i = 0; i < taskRendered.heldOut.length; i++) {
      const h = taskRendered.heldOut[i];
      const cand = await renderCandidateOnStem({
        code, mode: 'instrument', midiEvents: h.midi.events, durationSec: h.midi.durationSec,
      });
      perSeq.push({seq: h.name, ...scoreOnDisjointTarget(bundles[i], cand)});
    }
  } catch (err) {
    return {compiled: false, finite: false, error: String(err.message || err)};
  }
  if (perSeq.some(x => !x.finite)) return {compiled: true, finite: false, perSeq};
  const avg = k => round2(perSeq.reduce((s, x) => s + x[k], 0) / perSeq.length);
  const avg3 = k => round3(perSeq.reduce((s, x) => s + x[k], 0) / perSeq.length);
  return {
    compiled: true,
    finite: true,
    mean: {
      mrStftDb: avg('mrStftDb'),
      ltSpecDb: avg('ltSpecDb'),
      logMelL1Db: avg('logMelL1Db'),
      mfccL2: avg('mfccL2'),
      envRmsL1Db: avg('envRmsL1Db'),
      dynRangeErrDb: avg('dynRangeErrDb'),
      stereoCorrErr: avg3('stereoCorrErr'),
    },
    perSeq,
  };
}

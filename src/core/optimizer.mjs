// Fast headless C++ engine black-box slider optimizer + safe standalone Faust init patcher.
import {performance} from 'node:perf_hooks';
import {
  sandboxPool,
  floatStereoToAudioAsset,
  analyzeStereoBuffer,
} from '../runtime/faust-sandbox.mjs';
import {SR, precomputeStftDb, fastMrStftLossDb, precomputeEvalBundle, evaluateAgainstBundle} from './probes.mjs';

const round2 = x => Math.round(x * 100) / 100;

function isLogParam(p) {
  return (
    p.min > 0 &&
    p.max / p.min >= 10 &&
    /hz|freq|cut|damp|lp|hp|low|high|time|delay|ms|rate|lfo|q\b/i.test(`${p.label} ${p.address}`)
  );
}

function normToVal(p, u) {
  const c = Math.max(0, Math.min(1, u));
  if (isLogParam(p)) return p.min * Math.pow(p.max / p.min, c);
  return p.min + c * (p.max - p.min);
}

function valToNorm(p, v) {
  const clamped = Math.max(p.min, Math.min(p.max, v));
  if (p.max <= p.min) return 0;
  if (isLogParam(p)) return Math.log(clamped / p.min) / Math.log(p.max / p.min);
  return (clamped - p.min) / (p.max - p.min);
}

function stripMeta(rawLabel) {
  return rawLabel.replace(/\s*\[[^\]]*\]/g, '').trim();
}

/**
 * Safely patch Faust hslider/vslider/nentry initial values in source code so the
 * optimized result is a 100% standalone, self-contained .dsp file.
 * Matches exact stripped label (never loose substrings!) and verifies numeric bounds.
 */
export function patchFaustSliderInits(code, params, bestVals) {
  const sliderRe = /((?:hslider|vslider|nentry)\s*\(\s*"([^"]+)"\s*,\s*)([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)(\s*,\s*([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s*,\s*([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?))/g;
  const usedIdx = new Set();

  return code.replace(sliderRe, (full, prefix, rawQuoted, oldInit, rest, minStr, maxStr) => {
    const cleanQuoted = stripMeta(rawQuoted);
    const shortQuoted = cleanQuoted.split('/').pop().trim();
    const sMin = Number(minStr), sMax = Number(maxStr);

    // 1. Exact clean label match with compatible bounds
    let matchIdx = -1;
    for (let i = 0; i < params.length; i++) {
      if (usedIdx.has(i)) continue;
      const p = params[i];
      const pClean = stripMeta(p.label);
      const boundsMatch =
        Number.isFinite(sMin) && Number.isFinite(sMax)
          ? Math.abs(sMin - p.min) <= Math.max(1e-3, Math.abs(p.min) * 0.02) &&
            Math.abs(sMax - p.max) <= Math.max(1e-3, Math.abs(p.max) * 0.02)
          : true;
      if (pClean === cleanQuoted && boundsMatch) {
        matchIdx = i;
        break;
      }
    }
    // 2. Fallback: exact short label match + exact bounds + exact init match (for hgroup-nested sliders)
    if (matchIdx < 0) {
      const sInit = Number(oldInit);
      for (let i = 0; i < params.length; i++) {
        if (usedIdx.has(i)) continue;
        const p = params[i];
        const pShort = stripMeta(p.label).split('/').pop().trim();
        const boundsMatch =
          Math.abs(sMin - p.min) <= Math.max(1e-3, Math.abs(p.min) * 0.02) &&
          Math.abs(sMax - p.max) <= Math.max(1e-3, Math.abs(p.max) * 0.02);
        const initMatch = Math.abs(sInit - p.init) <= Math.max(1e-3, Math.abs(p.init) * 0.02);
        if (pShort === shortQuoted && boundsMatch && initMatch) {
          matchIdx = i;
          break;
        }
      }
    }
    if (matchIdx < 0) return full;
    usedIdx.add(matchIdx);

    let v = bestVals[matchIdx];
    if (Number.isFinite(sMin) && Number.isFinite(sMax)) {
      v = Math.max(sMin, Math.min(sMax, v));
    }
    const formatted = Number(v.toPrecision(5));
    return `${prefix}${formatted}${rest}`;
  });
}

/**
 * Compile Faust code once in headless C++ engine and optimize all exposed sliders
 * directly against Multi-Resolution Log-STFT L1 loss on (dry, target).
 */
export async function optimizeFaustSliders(
  code,
  dry,
  target,
  {budget = 180, targetSpec = null, evalBundle = null, compositeLoss = true, rngSeed = 0x5eed1234} = {}
) {
  const bundle = evalBundle || precomputeEvalBundle(target, {modStartSec: 1.28, modEndSec: Math.min(2.78, target.left.length / SR)});
  const spec = targetSpec || bundle.mrStft;
  const frames = dry.left.length;
  const asset = floatStereoToAudioAsset(dry.left, dry.right, SR);
  const t0 = performance.now();

  return sandboxPool.run(async engine => {
    const loadRes = await engine.request({
      op: 'load',
      audioAssets: {stem: asset},
      racks: [{audioTrack: true, gain: 1, pan: 0, effects: [{id: 'effect', code}]}],
    });
    const params = (loadRes.parameters?.[0] ?? []).filter(
      p => p.device === 'effect' && Number.isFinite(p.min) && Number.isFinite(p.max) && p.max > p.min
    );

    const renderWithVals = async vals => {
      for (let i = 0; i < params.length; i++) {
        await engine.request({
          op: 'setParam',
          track: 0,
          device: 'effect',
          address: params[i].address,
          value: vals[i],
        });
      }
      const events = params.map((p, i) => ({
        time: 0,
        track: 0,
        device: 'effect',
        address: p.address,
        value: vals[i],
      }));
      await engine.request({
        op: 'play',
        events,
        audioClips: [{assetId: 'stem', track: 0, time: 0, duration: frames / SR, offset: 0}],
        position: 0,
        end: frames / SR,
      });
      const left = new Float32Array(frames), right = new Float32Array(frames);
      for (let off = 0; off < frames; off += 16384) {
        const n = Math.min(16384, frames - off);
        const out = await engine.request({op: 'render', frames: n});
        for (let i = 0; i < n; i++) {
          left[off + i] = out.left[i];
          right[off + i] = out.right[i];
        }
      }
      const stats = analyzeStereoBuffer(left, right, {activeEnd: frames, tailStart: Math.round(frames * 0.5)});
      if (!stats.finite || stats.peak > 5.0) {
        return {loss: 999, mrStftDb: 999, left, right, vals, finite: stats.finite, peak: stats.peak};
      }
      if (compositeLoss) {
        const m = evaluateAgainstBundle(bundle, {left, right});
        const comp = m.mrStftDb + 0.45 * m.ltSpecDb + 0.35 * m.modErr;
        return {loss: comp, mrStftDb: m.mrStftDb, left, right, vals, finite: true, peak: stats.peak};
      }
      const mr = fastMrStftLossDb(spec, {left, right});
      return {loss: mr, mrStftDb: mr, left, right, vals, finite: true, peak: stats.peak};
    };

    if (params.length === 0) {
      const r0 = await renderWithVals([]);
      return {
        initLoss: round2(r0.mrStftDb),
        bestLoss: round2(r0.mrStftDb),
        evals: 1,
        optMs: Math.round(performance.now() - t0),
        params: [],
        bestVals: [],
        bestAudio: {left: r0.left, right: r0.right},
        sliderSummary: [],
        patchedCode: code,
      };
    }

    let evals = 0;
    const evalU = async uVec => {
      evals++;
      return renderWithVals(params.map((p, i) => normToVal(p, uVec[i])));
    };

    // Deterministic PRNG for reproducible runs
    let seed = rngSeed >>> 0;
    const rand = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 0x100000000; };
    const randn = () => Math.sqrt(-2 * Math.log(Math.max(1e-9, rand()))) * Math.cos(2 * Math.PI * rand());

    let bestU = params.map(p => valToNorm(p, p.init));
    let best = await evalU(bestU);
    const initLoss = best.mrStftDb;

    // Stage 1: Coarse-to-fine Coordinate Pattern Search (60% of budget)
    const coordBudget = Math.floor(budget * 0.60);
    for (const step of [0.28, 0.14, 0.06, 0.025]) {
      if (evals >= coordBudget) break;
      let improved = false;
      for (let d = 0; d < params.length && evals < coordBudget; d++) {
        for (const dir of [+1, -1]) {
          if (evals >= coordBudget) break;
          const cu = bestU.slice();
          const nxt = Math.max(0, Math.min(1, cu[d] + dir * step));
          if (Math.abs(nxt - cu[d]) < 1e-6) continue;
          cu[d] = nxt;
          const r = await evalU(cu);
          if (r.loss < best.loss - 1e-4) {
            best = r;
            bestU = cu;
            improved = true;
            break;
          }
        }
      }
      if (!improved && step <= 0.06) break;
    }

    // Stage 2: Adaptive (1+1)-ES with alternating sparse (2-3 slider) & full-vector steps
    let sigma = 0.12;
    let successes = 0;
    let win = 0;
    let iter = 0;
    while (evals < budget) {
      iter++;
      const cu = bestU.slice();
      if (params.length > 4 && iter % 3 !== 0) {
        // Sparse subspace move (2-3 coupled sliders, e.g. drive+gain or rate+depth)
        const k = Math.min(params.length, 2 + (iter % 2));
        for (let j = 0; j < k; j++) {
          const idx = Math.floor(rand() * params.length);
          cu[idx] = Math.max(0, Math.min(1, cu[idx] + randn() * sigma * 1.3));
        }
      } else {
        for (let i = 0; i < params.length; i++) {
          cu[i] = Math.max(0, Math.min(1, cu[i] + randn() * sigma));
        }
      }
      const r = await evalU(cu);
      win++;
      if (r.loss < best.loss - 1e-4) {
        best = r;
        bestU = cu;
        successes++;
      }
      if (win >= 10) {
        sigma = successes / win > 0.2 ? Math.min(0.26, sigma * 1.25) : Math.max(0.012, sigma * 0.78);
        successes = 0;
        win = 0;
      }
    }

    const sliderSummary = params.map((p, i) => {
      const u = bestU[i];
      return {
        label: p.label,
        init: round2(p.init),
        optimized: Number(best.vals[i].toPrecision(4)),
        min: round2(p.min),
        max: round2(p.max),
        boundStatus: u <= 0.02 ? 'HIT_MIN' : u >= 0.98 ? 'HIT_MAX' : 'interior',
      };
    });

    return {
      initLoss: round2(initLoss),
      bestLoss: round2(best.mrStftDb),
      bestCompositeLoss: round2(best.loss),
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

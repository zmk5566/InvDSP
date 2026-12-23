// Builds the universal 2.8s reference musical phrase stem + held-out generalization stems
// and renders hidden targets (both Faust and Non-Faust pure-JS black-box FX!).
import {
  renderCandidateOnStem,
  encodeStereoWav,
} from '../runtime/faust-sandbox.mjs';
import {read16BitStereoWav} from '../runtime/faust-sandbox.mjs';
import {SR, REF_REGIONS} from '../core/probes.mjs';

/**
 * Single universal 2.8 s stereo reference phrase (`ref_phrase`):
 *   0.00..0.45 s : punchy musical chord burst (from music_burst.wav)
 *   0.45..1.25 s : clean 0.80 s musical rest (exposes delay taps & reverb decay!)
 *   1.25..2.80 s : sustained quiet->loud musical phrase (from music_dynamics.wav, scaled cleanly)
 *                  -> exposes compression, level-dependent nonlinearity, AND 0.5-12 Hz LFO modulation!
 *
 * Completely separate held-out test stems (`music_full.wav` and `music_dynamics.wav` full 2.0s)
 * are NEVER seen during fitting/optimization.
 */
let cachedStems = null;
export function getUniversalStems() {
  if (cachedStems) return cachedStems;
  const refStereo = read16BitStereoWav('ref_phrase_stereo.wav');
  const full = read16BitStereoWav('music_full.wav');
  const dyn = read16BitStereoWav('music_dynamics.wav');

  cachedStems = {
    ref: {
      left: refStereo.left,
      right: refStereo.right,
      wav: encodeStereoWav(refStereo.left, refStereo.right, SR),
    },
    heldOutFull: {left: full.left, right: full.right},
    heldOutDyn: {left: dyn.left, right: dyn.right},
  };
  return cachedStems;
}

// =========================================================================
// Non-Faust Pure JavaScript Black-Box FX Processor (ZERO Faust ground truth!)
// Chain: Feedforward RMS Soft-Knee Compressor -> Asymmetric Arctan Fuzz -> RBJ Peak EQ + LPF
// =========================================================================
function biquadCoeffs(type, fc, Q, gainDb, sr = SR) {
  const w0 = (2 * Math.PI * fc) / sr;
  const cosW = Math.cos(w0), sinW = Math.sin(w0);
  const alpha = sinW / (2 * Q);
  const A = Math.pow(10, gainDb / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'peaking') {
    b0 = 1 + alpha * A; b1 = -2 * cosW; b2 = 1 - alpha * A;
    a0 = 1 + alpha / A; a1 = -2 * cosW; a2 = 1 - alpha / A;
  } else {
    // 2nd-order Butterworth lowpass
    b0 = (1 - cosW) / 2; b1 = 1 - cosW; b2 = (1 - cosW) / 2;
    a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
  }
  return {b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0};
}

function processBlackboxJsFuzzEqComp(input) {
  const n = input.left.length;
  const outL = new Float32Array(n), outR = new Float32Array(n);

  // Stage 1: Stereo-linked feedforward soft-knee compressor
  const attC = Math.exp(-1 / (0.006 * SR));
  const relC = Math.exp(-1 / (0.095 * SR));
  const threshDb = -20.0, ratio = 4.5, knee = 6.0;
  const makeup = Math.pow(10, 4.5 / 20);
  let envSq = 1e-8;

  // Stage 2: Asymmetric arctan fuzz + 1-pole DC blocker
  const drive = 3.8, bias = 0.22;
  let dcXL = 0, dcYL = 0, dcXR = 0, dcYR = 0;
  const dcR = 0.996;

  // Stage 3: RBJ Peaking EQ (1100 Hz, Q=1.5, +7.5 dB) + RBJ LPF (2800 Hz, Q=0.707)
  const pk = biquadCoeffs('peaking', 1100, 1.5, 7.5);
  const lp = biquadCoeffs('lowpass', 2800, 0.7071, 0);
  const mkState = () => ({x1: 0, x2: 0, y1: 0, y2: 0});
  const stepBiq = (c, s, x) => {
    const y = c.b0 * x + c.b1 * s.x1 + c.b2 * s.x2 - c.a1 * s.y1 - c.a2 * s.y2;
    s.x2 = s.x1; s.x1 = x; s.y2 = s.y1; s.y1 = y;
    return y;
  };
  const pkL = mkState(), pkR = mkState(), lpL = mkState(), lpR = mkState();

  for (let i = 0; i < n; i++) {
    let l = input.left[i], r = input.right[i];
    // 1. Compressor
    const p = 0.5 * (l * l + r * r);
    const coef = p > envSq ? attC : relC;
    envSq = coef * envSq + (1 - coef) * p;
    const envDb = 10 * Math.log10(Math.max(1e-10, envSq));
    let overDb = envDb - threshDb;
    let grDb = 0;
    if (overDb > knee / 2) {
      grDb = overDb * (1 - 1 / ratio);
    } else if (overDb > -knee / 2) {
      const x = overDb + knee / 2;
      grDb = (1 - 1 / ratio) * (x * x) / (2 * knee);
    }
    const compG = Math.pow(10, -grDb / 20) * makeup;
    l *= compG; r *= compG;

    // 2. Asymmetric arctan fuzz + DC block
    const fL = (2 / Math.PI) * Math.atan(l * drive + bias);
    const fR = (2 / Math.PI) * Math.atan(r * drive + bias);
    const bL = fL - dcXL + dcR * dcYL; dcXL = fL; dcYL = bL;
    const bR = fR - dcXR + dcR * dcYR; dcXR = fR; dcYR = bR;

    // 3. Peak EQ + LPF + clean output trim
    outL[i] = stepBiq(lp, lpL, stepBiq(pk, pkL, bL)) * 0.55;
    outR[i] = stepBiq(lp, lpR, stepBiq(pk, pkR, bR)) * 0.55;
  }
  return {left: outL, right: outR};
}

// =========================================================================
// Day-1 Gate: 3 Diverse Hidden FX Targets (Delay+Sat, Modulation, Non-Faust Black-Box!)
// =========================================================================
export const DAY1_TARGETS = [
  {
    id: 'gate_01_sat_lpf_asym_delay',
    family: 'compound_sat_filter_delay',
    isBlackboxNonFaust: false,
    faustCode: `
import("stdfaust.lib");
declare name "Hidden Target 1";
drive = 3.0;
bias = 0.16;
lpfHz = 1400.0;
dL = int(0.180 * ma.SR);
dR = int(0.290 * ma.SR);
fb = 0.46;
wet = 0.45;
dampHz = 2200.0;
sat = *(drive) : +(bias) : ma.tanh : fi.dcblocker : *(0.58) : fi.lowpass(2, lpfHz);
delayLine(d) = (+ : de.delay(48000, d) : fi.lowpass(1, dampHz)) ~ *(fb);
process = (sat, sat) <: (_, _, (delayLine(dL), delayLine(dR))) :
  (par(i, 2, *(1 - wet)), par(i, 2, *(wet))) :> (_, _);
`,
  },
  {
    id: 'gate_02_stereo_chorus_tremolo',
    family: 'modulation_chorus_tremolo',
    isBlackboxNonFaust: false,
    faustCode: `
import("stdfaust.lib");
declare name "Hidden Target 2";
// Quadrature stereo chorus (1.3 Hz, 14 ms +/- 4.5 ms) + stereo tremolo (4.2 Hz, depth 0.45) + gentle high rolloff
lfoC_L = os.osc(1.3);
lfoC_R = os.oscp(1.3, ma.PI * 0.5);
dL = (0.014 + 0.0045 * lfoC_L) * ma.SR;
dR = (0.014 + 0.0045 * lfoC_R) * ma.SR;
trem = 1.0 - 0.45 * (0.5 + 0.5 * os.osc(4.2));
wet = 0.55;
process(l, r) = (lOut * trem : fi.lowpass(1, 5500)), (rOut * trem : fi.lowpass(1, 5500))
with {
  cL = l : de.fdelay(4096, dL);
  cR = r : de.fdelay(4096, dR);
  lOut = l * (1.0 - wet) + cL * wet;
  rOut = r * (1.0 - wet) + cR * wet;
};
`,
  },
  {
    id: 'gate_03_blackbox_js_comp_fuzz_eq',
    family: 'non_faust_blackbox_dynamics_fuzz_eq',
    isBlackboxNonFaust: true,
    jsProcessor: processBlackboxJsFuzzEqComp,
  },
];

const targetCache = new Map();
export async function renderTargetAllStems(targetDef) {
  if (targetCache.has(targetDef.id)) return targetCache.get(targetDef.id);
  const stems = getUniversalStems();
  const runOne = async buf => {
    if (targetDef.isBlackboxNonFaust) return targetDef.jsProcessor(buf);
    return renderCandidateOnStem({
      code: targetDef.faustCode,
      mode: 'effect',
      left: buf.left,
      right: buf.right,
      durationSec: buf.left.length / SR,
    });
  };
  const refWet = await runOne(stems.ref);
  const fullWet = await runOne(stems.heldOutFull);
  const dynWet = await runOne(stems.heldOutDyn);
  const entry = {
    refWet,
    refWetWav: encodeStereoWav(refWet.left, refWet.right, SR),
    fullWet,
    dynWet,
  };
  targetCache.set(targetDef.id, entry);
  return entry;
}

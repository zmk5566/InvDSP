// InvAFx-12: 12-Task Multi-Family Audio-to-Faust Inverse Synthesis Benchmark
// Covers 5 core audio post-production DSP families (2 tasks each) + 2 distinct
// Non-Faust Pure-JavaScript Black-Box chains (zero Faust ground truth!).
import {
  renderCandidateOnStem,
  encodeStereoWav,
} from '../runtime/faust-sandbox.mjs';
import {SR} from '../core/probes.mjs';
import {getUniversalStems} from './stems_and_targets.mjs';

// =========================================================================
// Pure-JS RBJ Audio EQ Cookbook Biquad Helper (for Non-Faust Black-Box Targets)
// =========================================================================
function rbjBiquad(type, fc, Q, gainDb, sr = SR) {
  const w0 = (2 * Math.PI * fc) / sr;
  const cosW = Math.cos(w0), sinW = Math.sin(w0);
  const alpha = sinW / (2 * Q);
  const A = Math.pow(10, gainDb / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'peaking') {
    b0 = 1 + alpha * A; b1 = -2 * cosW; b2 = 1 - alpha * A;
    a0 = 1 + alpha / A; a1 = -2 * cosW; a2 = 1 - alpha / A;
  } else if (type === 'highpass') {
    b0 = (1 + cosW) / 2; b1 = -(1 + cosW); b2 = (1 + cosW) / 2;
    a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
  } else if (type === 'highshelf') {
    const sq = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) + (A - 1) * cosW + sq);
    b1 = -2 * A * ((A - 1) + (A + 1) * cosW);
    b2 = A * ((A + 1) + (A - 1) * cosW - sq);
    a0 = (A + 1) - (A - 1) * cosW + sq;
    a1 = 2 * ((A - 1) - (A + 1) * cosW);
    a2 = (A + 1) - (A - 1) * cosW - sq;
  } else {
    // lowpass
    b0 = (1 - cosW) / 2; b1 = 1 - cosW; b2 = (1 - cosW) / 2;
    a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
  }
  return {b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0};
}

function mkBiquadState() { return {x1: 0, x2: 0, y1: 0, y2: 0}; }
function stepBiquad(c, s, x) {
  const y = c.b0 * x + c.b1 * s.x1 + c.b2 * s.x2 - c.a1 * s.y1 - c.a2 * s.y2;
  s.x2 = s.x1; s.x1 = x; s.y2 = s.y1; s.y1 = y;
  return y;
}

// Non-Faust Black-Box #1: RMS Soft-Knee Comp -> Asymmetric Arctan Fuzz -> RBJ Peak EQ + LPF
function bbJsCompFuzzEq(input) {
  const n = input.left.length;
  const outL = new Float32Array(n), outR = new Float32Array(n);
  const attC = Math.exp(-1 / (0.006 * SR)), relC = Math.exp(-1 / (0.095 * SR));
  const threshDb = -20.0, ratio = 4.5, knee = 6.0, makeup = Math.pow(10, 4.5 / 20);
  let envSq = 1e-8;
  const drive = 3.8, bias = 0.22, dcR = 0.996;
  let dcXL = 0, dcYL = 0, dcXR = 0, dcYR = 0;
  const pk = rbjBiquad('peaking', 1100, 1.5, 7.5);
  const lp = rbjBiquad('lowpass', 2800, 0.7071, 0);
  const pkL = mkBiquadState(), pkR = mkBiquadState(), lpL = mkBiquadState(), lpR = mkBiquadState();

  for (let i = 0; i < n; i++) {
    let l = input.left[i], r = input.right[i];
    const p = 0.5 * (l * l + r * r);
    const coef = p > envSq ? attC : relC;
    envSq = coef * envSq + (1 - coef) * p;
    const envDb = 10 * Math.log10(Math.max(1e-10, envSq));
    const overDb = envDb - threshDb;
    let grDb = 0;
    if (overDb > knee / 2) grDb = overDb * (1 - 1 / ratio);
    else if (overDb > -knee / 2) { const x = overDb + knee / 2; grDb = (1 - 1 / ratio) * (x * x) / (2 * knee); }
    const compG = Math.pow(10, -grDb / 20) * makeup;
    l *= compG; r *= compG;

    const fL = (2 / Math.PI) * Math.atan(l * drive + bias);
    const fR = (2 / Math.PI) * Math.atan(r * drive + bias);
    const bL = fL - dcXL + dcR * dcYL; dcXL = fL; dcYL = bL;
    const bR = fR - dcXR + dcR * dcYR; dcXR = fR; dcYR = bR;

    outL[i] = stepBiquad(lp, lpL, stepBiquad(pk, pkL, bL)) * 0.55;
    outR[i] = stepBiquad(lp, lpR, stepBiquad(pk, pkR, bR)) * 0.55;
  }
  return {left: outL, right: outR};
}

// Non-Faust Black-Box #2: RBJ Highpass + High-Shelf Brightener -> Cross-Coupled Stereo Ping-Pong Delay
function bbJsTiltPingPong(input) {
  const n = input.left.length;
  const outL = new Float32Array(n), outR = new Float32Array(n);
  const hp = rbjBiquad('highpass', 150, 0.7071, 0);
  const hs = rbjBiquad('highshelf', 3200, 0.7071, 5.0);
  const hpL = mkBiquadState(), hpR = mkBiquadState(), hsL = mkBiquadState(), hsR = mkBiquadState();

  const dL = Math.round(0.165 * SR);
  const dR = Math.round(0.245 * SR);
  const bufSize = 32768;
  const bufL = new Float32Array(bufSize), bufR = new Float32Array(bufSize);
  let wr = 0;
  const fb = 0.48, wet = 0.46;
  // 1-pole loop damping LPF at 2600 Hz
  const aLp = Math.exp((-2 * Math.PI * 2600) / SR);
  let dampL = 0, dampR = 0;

  for (let i = 0; i < n; i++) {
    const dryL = stepBiquad(hs, hsL, stepBiquad(hp, hpL, input.left[i])) * 0.85;
    const dryR = stepBiquad(hs, hsR, stepBiquad(hp, hpR, input.right[i])) * 0.85;
    const tapL = bufL[(wr - dL + bufSize) % bufSize];
    const tapR = bufR[(wr - dR + bufSize) % bufSize];
    dampL = (1 - aLp) * tapL + aLp * dampL;
    dampR = (1 - aLp) * tapR + aLp * dampR;
    // Cross-coupled ping-pong feedback (L feeds R, R feeds L)
    bufL[wr] = dryL + fb * dampR;
    bufR[wr] = dryR + fb * dampL;
    wr = (wr + 1) % bufSize;
    outL[i] = dryL * (1 - wet) + tapL * wet;
    outR[i] = dryR * (1 - wet) + tapR * wet;
  }
  return {left: outL, right: outR};
}

// =========================================================================
// The 12 InvAFx-12 Benchmark Targets
// =========================================================================
export const INVAFX12_TASKS = [
  // --- Family 1: Nonlinear / Saturation ---
  {
    id: 'afx_01_warm_asym_drive',
    family: 'nonlinear',
    isBlackboxNonFaust: false,
    isModulated: false,
    description: 'HPF 70 Hz -> asymmetric tanh drive (4.5, bias 0.22) -> DC block -> warm LPF 3200 Hz',
    faustCode: `
import("stdfaust.lib");
declare name "Ref 01 Warm Asym Drive";
sat = fi.highpass(2, 70) : *(4.5) : +(0.22) : ma.tanh : fi.dcblocker : fi.lowpass(2, 3200) : *(0.52);
process = sat, sat;
`,
  },
  {
    id: 'afx_02_lofi_bitcrush_bp',
    family: 'nonlinear',
    isBlackboxNonFaust: false,
    isModulated: false,
    description: 'Sample-rate crush (8500 Hz) + 5-bit quantization + telephone bandpass (380-2800 Hz)',
    faustCode: `
import("stdfaust.lib");
declare name "Ref 02 LoFi Bitcrush Bandpass";
quant(x) = rint(x * 16.0) / 16.0;
crush = ba.downSample(8500) : quant : fi.highpass(2, 380) : fi.lowpass(2, 2800) : *(0.85);
process = crush, crush;
`,
  },

  // --- Family 2: Spectral / EQ / Spatial Imaging ---
  {
    id: 'afx_03_resonant_tilt_eq',
    family: 'spectral',
    isBlackboxNonFaust: false,
    isModulated: false,
    description: 'HPF 130 Hz -> resonant peaking boost (+9.5 dB @ 1600 Hz, BW 360 Hz) -> LPF 4800 Hz',
    faustCode: `
import("stdfaust.lib");
declare name "Ref 03 Resonant Tilt EQ";
eq = fi.highpass(2, 130) : fi.peak_eq(9.5, 1600, 360) : fi.lowpass(2, 4800) : *(0.72);
process = eq, eq;
`,
  },
  {
    id: 'afx_04_haas_widener_scoop',
    family: 'spectral',
    isBlackboxNonFaust: false,
    isModulated: false,
    description: 'Haas stereo offset (R delayed 12 ms) + mid scoop (-8 dB @ 550 Hz) + bright high-shelf (+6 dB > 2.8 kHz)',
    faustCode: `
import("stdfaust.lib");
declare name "Ref 04 Haas Widener Scoop";
tone = fi.peak_eq(-8.0, 550, 380) : fi.high_shelf(6.0, 2800) : *(0.55);
process(l, r) = (l : tone), (r : de.delay(4096, int(0.012 * ma.SR)) : tone);
`,
  },

  // --- Family 3: Dynamics ---
  {
    id: 'afx_05_punchy_bus_comp',
    family: 'dynamics',
    isBlackboxNonFaust: false,
    isModulated: false,
    description: 'Stereo-linked bus compressor (6:1, -24 dB, 5 ms / 85 ms) + +5 dB makeup + gentle tanh ceiling',
    faustCode: `
import("stdfaust.lib");
declare name "Ref 05 Punchy Bus Comp";
process = co.compressor_stereo(6.0, -24.0, 0.005, 0.085) : par(i, 2, *(ba.db2linear(5.0)) : ma.tanh : *(0.72));
`,
  },
  {
    id: 'afx_06_multiband_dynamics',
    family: 'dynamics',
    isBlackboxNonFaust: false,
    isModulated: false,
    description: '3-band LR4 multiband compressor (260 Hz / 2600 Hz) tightening bass (5:1) & sculpting bright presence (+5 dB high band)',
    faustCode: `
import("stdfaust.lib");
declare name "Ref 06 Multiband Dynamics";
cLow = co.compressor_stereo(5.5, -22.0, 0.005, 0.09);
cMid = co.compressor_stereo(3.5, -26.0, 0.004, 0.08);
cHi  = co.compressor_stereo(4.0, -32.0, 0.003, 0.07);
process(l, r) = (lOut : ma.tanh : *(0.72)), (rOut : ma.tanh : *(0.72))
with {
  lb = l : fi.crossover3LR4(260.0, 2600.0);
  rb = r : fi.crossover3LR4(260.0, 2600.0);
  lo = ((lb:_,!,!), (rb:_,!,!)) : cLow : par(i, 2, *(0.85));
  mi = ((lb:!,_,!), (rb:!,_,!)) : cMid : par(i, 2, *(1.35));
  hi = ((lb:!,!,_), (rb:!,!,_)) : cHi  : par(i, 2, *(2.10));
  lOut = (lo:_,!) + (mi:_,!) + (hi:_,!);
  rOut = (lo:!,_) + (mi:!,_) + (hi:!,_);
};
`,
  },

  // --- Family 4: Modulation (Time-Varying LFO) ---
  {
    id: 'afx_07_stereo_tremolo_tone',
    family: 'modulation',
    isBlackboxNonFaust: false,
    isModulated: true,
    description: 'Quadrature stereo auto-pan tremolo (3.6 Hz, depth 0.55, 90-deg L/R offset) + warm LPF 4500 Hz',
    faustCode: `
import("stdfaust.lib");
declare name "Ref 07 Stereo Tremolo Tone";
mL = 1.0 - 0.55 * (0.5 + 0.5 * os.osc(3.6));
mR = 1.0 - 0.55 * (0.5 + 0.5 * os.oscp(3.6, ma.PI * 0.5));
process(l, r) = (l * mL : fi.lowpass(2, 4500)), (r * mR : fi.lowpass(2, 4500));
`,
  },
  {
    id: 'afx_08_quad_chorus_warm',
    family: 'modulation',
    isBlackboxNonFaust: false,
    isModulated: true,
    description: 'Quadrature stereo chorus (1.25 Hz, 14 ms +/- 4.5 ms, wet 0.55) + warm 1-pole LPF 5200 Hz',
    faustCode: `
import("stdfaust.lib");
declare name "Ref 08 Quad Chorus Warm";
dL = (0.014 + 0.0045 * os.osc(1.25)) * ma.SR;
dR = (0.014 + 0.0045 * os.oscp(1.25, ma.PI * 0.5)) * ma.SR;
wet = 0.55;
process(l, r) = ((l * (1.0 - wet) + (l : de.fdelay(4096, dL)) * wet) : fi.lowpass(1, 5200)),
                ((r * (1.0 - wet) + (r : de.fdelay(4096, dR)) * wet) : fi.lowpass(1, 5200));
`,
  },

  // --- Family 5: Time-Space (Compound Delay & Reverb) ---
  {
    id: 'afx_09_sat_lpf_asym_delay',
    family: 'time_space',
    isBlackboxNonFaust: false,
    isModulated: false,
    description: 'Asymmetric tanh sat (3.0, bias 0.16) -> 2nd-order LPF 1400 Hz -> asymmetric stereo delay (180/290 ms, fb 0.46)',
    faustCode: `
import("stdfaust.lib");
declare name "Ref 09 Sat LPF Asym Delay";
sat = *(3.0) : +(0.16) : ma.tanh : fi.dcblocker : *(0.58) : fi.lowpass(2, 1400);
delayLine(d) = (+ : de.delay(48000, d) : fi.lowpass(1, 2200)) ~ *(0.46);
process = (sat, sat) <: (_, _, (delayLine(int(0.180 * ma.SR)), delayLine(int(0.290 * ma.SR)))) :
  (par(i, 2, *(0.55)), par(i, 2, *(0.45))) :> (_, _);
`,
  },
  {
    id: 'afx_10_dark_hall_reverb',
    family: 'time_space',
    isBlackboxNonFaust: false,
    isModulated: false,
    description: 'HPF 160 Hz -> damped stereo hall freeverb (fb1=0.82, fb2=0.80, damp=0.55, wet 0.42) + LPF 4200 Hz',
    faustCode: `
import("stdfaust.lib");
declare name "Ref 10 Dark Hall Reverb";
rev = re.stereo_freeverb(0.82, 0.80, 0.55, 23);
process(l, r) = (l * 0.62 + wL * 0.24 : fi.lowpass(1, 4200)), (r * 0.62 + wR * 0.24 : fi.lowpass(1, 4200))
with {
  inL = l : fi.highpass(1, 160);
  inR = r : fi.highpass(1, 160);
  w = (inL, inR) : rev;
  wL = w : _, !;
  wR = w : !, _;
};
`,
  },

  // --- Family 6: True Non-Faust Pure-JS Black-Box Chains ---
  {
    id: 'afx_11_bbjs_comp_fuzz_eq',
    family: 'non_faust_blackbox',
    isBlackboxNonFaust: true,
    isModulated: false,
    description: '[PURE JS BLACK-BOX] Soft-knee RMS comp -> asymmetric atan fuzz -> RBJ peak EQ 1100 Hz +7.5 dB + LPF 2800 Hz',
    jsProcessor: bbJsCompFuzzEq,
  },
  {
    id: 'afx_12_bbjs_tilt_pingpong',
    family: 'non_faust_blackbox',
    isBlackboxNonFaust: true,
    isModulated: false,
    description: '[PURE JS BLACK-BOX] RBJ HPF 150 Hz + high-shelf +5 dB @ 3.2 kHz -> cross-coupled stereo ping-pong delay (165/245 ms, fb 0.48)',
    jsProcessor: bbJsTiltPingPong,
  },
];

const cache = new Map();
export async function renderInvAFxTask(taskDef) {
  if (cache.has(taskDef.id)) return cache.get(taskDef.id);
  const stems = getUniversalStems();
  const runOne = async buf => {
    if (taskDef.isBlackboxNonFaust) return taskDef.jsProcessor(buf);
    return renderCandidateOnStem({
      code: taskDef.faustCode,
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
  cache.set(taskDef.id, entry);
  return entry;
}

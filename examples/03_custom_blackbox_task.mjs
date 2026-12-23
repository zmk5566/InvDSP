// Example 3 (Zero API Keys): Define your own non-Faust black-box effect processor
// (e.g., custom JS/C++/Python DSP or hardware pedal), extract acoustic probes F_probe,
// and benchmark any candidate Faust .dsp against InvDSP's 4 disjoint unseen stereo songs
// and 5 strictly unoptimized metrics (Log-Mel*, MFCC*, EnvRMS*, DR-Err*, LRCorr*).
//
// Run:
//   node examples/03_custom_blackbox_task.mjs
import {
  extractUniversalFingerprint,
  optimizeFaustSliders,
  evaluateCodeOnDisjointStereo,
  shutdownSandbox,
} from '../src/index.mjs';
import {getUniversalStems} from '../src/benchmarks/stems_and_targets.mjs';

// Any external black-box stereo processor: takes {left, right} Float32Arrays -> returns {left, right}
function myCustomStereoBlackBox({left, right}) {
  const n = left.length;
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  // Example: asymmetric soft clipper + 6 ms stereo Haas spread on Right channel
  const haasSamples = Math.round(0.006 * 48000);
  for (let i = 0; i < n; i++) {
    const l = Math.tanh(left[i] * 2.4 + 0.12) * 0.65;
    const rSrc = i >= haasSamples ? right[i - haasSamples] : 0;
    const r = Math.tanh(rSrc * 2.4 + 0.12) * 0.65;
    outL[i] = l;
    outR[i] = r;
  }
  return {left: outL, right: outR};
}

const CUSTOM_TASK = {
  id: 'custom_asym_haas',
  family: 'custom_blackbox',
  isBlackboxNonFaust: true,
  isModulated: false,
  jsProcessor: myCustomStereoBlackBox,
};

const CANDIDATE_DSP = `
import("stdfaust.lib");
declare name "AsymHaasCandidate";
drive   = hslider("Drive", 2.0, 0.5, 8.0, 0.05);
bias    = hslider("Bias", 0.0, -0.4, 0.4, 0.01);
haasMs  = hslider("Right Delay ms", 4.0, 0.1, 25.0, 0.1);
gain    = hslider("Output Gain", 0.6, 0.1, 1.5, 0.01);
sat(x)  = ma.tanh(x * drive + bias) * gain;
process(l, r) = sat(l), (r : de.fdelay(2048, haasMs * 0.001 * ma.SR) : sat);
`;

async function main() {
  const stems = getUniversalStems();
  const targetRef = myCustomStereoBlackBox(stems.ref);

  // 1. Extract task-agnostic acoustic probes F_probe
  const fp = extractUniversalFingerprint(stems.ref, targetRef);
  console.log('Target acoustic probe summary:', {
    wetActiveRmsDbFS: fp.overall.wetActiveRmsDbFS,
    wetPhraseStereoDiff: fp.overall.wetPhraseStereoDiff,
    wetPhraseLRCorr: fp.overall.wetPhraseLRCorr,
    dynamicsAndNonlinearity: fp.dynamicsAndNonlinearity,
  });

  // 2. Fit candidate Faust DSP via single-compile inner optimizer
  const opt = await optimizeFaustSliders(CANDIDATE_DSP, stems.ref, targetRef, {budget: 60});
  console.log(`\nFitted on 2.8 s probe: MR-STFT ${opt.initLoss} dB -> ${opt.bestLoss} dB (${opt.evals} evals)`);

  // 3. Evaluate standalone patched .dsp on all 4 unseen disjoint stereo songs (5 unoptimized metrics)
  const eval4 = await evaluateCodeOnDisjointStereo(opt.patchedCode, CUSTOM_TASK);
  console.log('\nUnseen 4-song disjoint true-stereo generalization:');
  console.log(eval4.mean);
}

main().finally(() => shutdownSandbox());

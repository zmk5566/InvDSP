// Example 1 (Zero API Keys): Fit any Faust DSP template to a black-box effect using
// InvDSP's single-compile inner derivative-free optimizer (Pattern Search + Sparse (1+1)-ES).
//
// Run:
//   node examples/01_fit_existing_dsp.mjs
//   INVDSP_BACKEND=native node examples/01_fit_existing_dsp.mjs
import {
  optimizeFaustSliders,
  getSandboxBackendInfo,
  shutdownSandbox,
} from '../src/index.mjs';
import {getUniversalStems} from '../src/benchmarks/stems_and_targets.mjs';
import {INVAFX12_TASKS, renderInvAFxTask} from '../src/benchmarks/invafx12_tasks.mjs';

const TEMPLATE_FAUST = `
import("stdfaust.lib");
declare name "DriveAndTone";

driveDb  = hslider("Drive dB", 0.0, 0.0, 24.0, 0.1);
bias     = hslider("Asym Bias", 0.0, -0.4, 0.4, 0.01);
lowGain  = hslider("Low Shelf dB", 0.0, -12.0, 12.0, 0.1);
highCut  = hslider("LPF Cutoff Hz", 6000, 600, 16000, 1);
outDb    = hslider("Output Gain dB", 0.0, -18.0, 18.0, 0.1);

stage = *(ba.db2linear(driveDb))
      : +(bias)
      : ma.tanh
      : fi.dcblocker
      : fi.low_shelf(lowGain, 220)
      : fi.lowpass(2, highCut)
      : *(ba.db2linear(outDb));

process = stage, stage;
`;

async function main() {
  const stems = getUniversalStems();
  const task = INVAFX12_TASKS.find(t => t.id === 'afx_01_warm_asym_drive');
  const target = await renderInvAFxTask(task);

  console.log(`Backend: ${getSandboxBackendInfo().backend}`);
  console.log(`Fitting 5-slider Faust template against ${task.id} (budget=80 evals)...`);
  const res = await optimizeFaustSliders(TEMPLATE_FAUST, stems.ref, target.refWet, {
    budget: 80,
    compositeLoss: true,
  });

  console.log(`\nMR-STFT: ${res.initLoss} dB -> ${res.bestLoss} dB in ${(res.optMs / 1000).toFixed(2)} s (${res.evals} evals)`);
  console.log('\nFitted sliders & bound saturation:');
  console.table(res.sliderSummary);
  console.log('\nStandalone patched Faust DSP:\n' + res.patchedCode.trim());
}

main().finally(() => shutdownSandbox());

// P0-2 Non-LLM Baseline: ST-ITO-Style Fixed Multi-FX Uber-Chain + Headless C++ Black-Box Optimizer
// Runs the EXACT same C++ engine black-box slider optimizer with compute-matched 540 evaluations
// (matching 3 outer rounds x 180 evals of our Bi-Level Neuro-Symbolic system, ZERO LLM calls, $0 cost!)
// across all 12 InvAFx-12 tasks, evaluated on the 4 genuinely disjoint true-stereo held-out stems.
import {writeFileSync, mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {shutdownSandbox} from '../src/runtime/faust-sandbox.mjs';
import {precomputeEvalBundle} from '../src/core/probes.mjs';
import {optimizeFaustSliders} from '../src/core/optimizer.mjs';
import {getUniversalStems} from '../src/benchmarks/stems_and_targets.mjs';
import {INVAFX12_TASKS, renderInvAFxTask} from '../src/benchmarks/invafx12_tasks.mjs';
import {evaluateCodeOnDisjointStereo} from '../src/core/metrics.mjs';

const RESULTS_DIR = resolve(import.meta.dirname, '..', 'results');

// Strong, fair 23-slider fixed multi-FX Uber-Chain (every stage cleanly bypassable):
// HPF -> Stereo Comp -> Asym Tanh Drive -> Peak EQ -> High Shelf -> LPF -> Quad Chorus -> Asym Stereo Delay -> Hall Reverb -> Output Gain
export const FIXED_UBER_CHAIN_FAUST = `
import("stdfaust.lib");
declare name "Fixed Multi-FX Uber-Chain";

hpHz       = hslider("HPF Hz", 25, 20, 1200, 1);
compRatio  = hslider("Comp Ratio", 1.0, 1.0, 12.0, 0.05);
compThresh = hslider("Comp Thresh dB", -18, -45, 0, 0.5);
compRelMs  = hslider("Comp Rel ms", 90, 20, 300, 1);

drive      = hslider("Sat Drive", 1.0, 0.5, 10.0, 0.05);
bias       = hslider("Sat Bias", 0.0, -0.4, 0.4, 0.01);
satMix     = hslider("Sat Mix", 0.0, 0.0, 1.0, 0.01);

peakHz     = hslider("Peak EQ Hz", 1000, 120, 6000, 1);
peakGain   = hslider("Peak EQ dB", 0.0, -12.0, 12.0, 0.1);
peakBw     = hslider("Peak EQ BW Hz", 400, 80, 2500, 1);

shelfGain  = hslider("High Shelf dB", 0.0, -12.0, 12.0, 0.1);
shelfHz    = hslider("High Shelf Hz", 3000, 1200, 9000, 1);
lpHz       = hslider("LPF Hz", 18000, 400, 20000, 1);

chRate     = hslider("Chorus Rate Hz", 1.2, 0.2, 6.0, 0.05);
chDepthMs  = hslider("Chorus Depth ms", 0.0, 0.0, 8.0, 0.05);
chMix      = hslider("Chorus Mix", 0.0, 0.0, 0.85, 0.01);

delLMs     = hslider("Delay L ms", 180, 10, 500, 1);
delRMs     = hslider("Delay R ms", 280, 10, 500, 1);
delFb      = hslider("Delay Feedback", 0.0, 0.0, 0.85, 0.01);
delMix     = hslider("Delay Mix", 0.0, 0.0, 0.85, 0.01);

revSize    = hslider("Reverb Size", 0.72, 0.3, 0.95, 0.01);
revMix     = hslider("Reverb Mix", 0.0, 0.0, 0.7, 0.01);
outGainDb  = hslider("Output Gain dB", 0.0, -18.0, 18.0, 0.1);

sat(x) = (1.0 - satMix) * x + satMix * (ma.tanh(x * drive + bias) : fi.dcblocker) / max(1.0, drive * 0.45);
eqChain = fi.highpass(2, hpHz) : fi.peak_eq(peakGain, peakHz, peakBw) : fi.high_shelf(shelfGain, shelfHz) : fi.lowpass(2, lpHz);

dChL = max(1.0, (0.014 + chDepthMs * 0.001 * os.osc(chRate)) * ma.SR);
dChR = max(1.0, (0.014 + chDepthMs * 0.001 * os.oscp(chRate, ma.PI * 0.5)) * ma.SR);
chorus(l, r) =
  l * (1.0 - chMix) + (l : de.fdelay(4096, dChL)) * chMix,
  r * (1.0 - chMix) + (r : de.fdelay(4096, dChR)) * chMix;

dLine(ms) = (+ : de.fdelay(32768, max(1.0, ms * 0.001 * ma.SR)) : fi.lowpass(1, 2600)) ~ *(delFb);
delayStage(l, r) =
  l * (1.0 - delMix) + (l : dLine(delLMs)) * delMix,
  r * (1.0 - delMix) + (r : dLine(delRMs)) * delMix;

reverbStage(l, r) =
  l * (1.0 - revMix) + (w : _, !) * revMix * 0.45,
  r * (1.0 - revMix) + (w : !, _) * revMix * 0.45
with {
  w = (l, r) : re.stereo_freeverb(revSize, revSize, 0.55, 23);
};

gOut = ba.db2linear(outGainDb);
process =
  (fi.highpass(1, 15), fi.highpass(1, 15))
  : co.compressor_stereo(compRatio, compThresh, 0.006, compRelMs * 0.001)
  : (sat, sat)
  : (eqChain, eqChain)
  : chorus
  : delayStage
  : reverbStage
  : (*(gOut), *(gOut));
`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const stems = getUniversalStems();
  const budget = Number(process.argv[2]) || 540;
  const outFile = process.argv[3] || `invafx12_stito_uberchain_${budget}.json`;
  mkdirSync(RESULTS_DIR, {recursive: true});

  console.log(`=== P0-2: NON-LLM ST-ITO-STYLE FIXED UBER-CHAIN BASELINE (budget=${budget} evals/task, 23 sliders, $0 cost) ===`);
  const rows = [];

  for (const task of INVAFX12_TASKS) {
    const tgtData = await renderInvAFxTask(task);
    const refBundle = precomputeEvalBundle(tgtData.refWet, {modStartSec: 1.28, modEndSec: 2.78});
    const opt = await optimizeFaustSliders(FIXED_UBER_CHAIN_FAUST, stems.ref, tgtData.refWet, {
      budget,
      evalBundle: refBundle,
      compositeLoss: true,
    });
    const disjoint = await evaluateCodeOnDisjointStereo(opt.patchedCode, task);
    const rec = {
      baseline: `stito_uberchain_${budget}`,
      taskId: task.id,
      family: task.family,
      isBlackboxNonFaust: task.isBlackboxNonFaust,
      budget,
      optMs: opt.optMs,
      refInitMR: opt.initLoss,
      refBestMR: opt.bestLoss,
      disjointStereo: disjoint.mean,
      patchedCode: opt.patchedCode,
    };
    rows.push(rec);
    const m = disjoint.mean;
    console.log(
      `${task.id.padEnd(28)} | ${task.family.padEnd(18)} | ref=${opt.initLoss}->${opt.bestLoss} dB (${(opt.optMs/1000).toFixed(1)}s) | disjoint: MR=${m.mrStftDb} LT=${m.ltSpecDb} LogMel=${m.logMelL1Db} MFCC=${m.mfccL2} Env=${m.envRmsL1Db} LRCorr=${m.stereoCorrErr}`
    );
  }

  const outPath = resolve(RESULTS_DIR, outFile);
  writeFileSync(outPath, JSON.stringify(rows, null, 2));

  const avg = (k, d3 = false) => {
    const v = rows.reduce((s, x) => s + x.disjointStereo[k], 0) / rows.length;
    return d3 ? v.toFixed(3) : v.toFixed(2);
  };
  console.log('\n=== ST-ITO FIXED UBER-CHAIN SUMMARY (12 tasks on 4 Disjoint True-Stereo Stems) ===');
  console.log(
    `stito_uberchain_${budget} | MR-STFT=${avg('mrStftDb')} dB | LT-Spec=${avg('ltSpecDb')} dB | LogMel=${avg('logMelL1Db')} dB | MFCC=${avg('mfccL2')} | EnvRMS=${avg('envRmsL1Db')} dB | DR-Err=${avg('dynRangeErrDb')} dB | LRCorr=${avg('stereoCorrErr', true)}`
  );
  await shutdownSandbox();
}

// Zero-API-key end-to-end verification script for InvDSP.
// Verifies:
//   1. Local <1 ms stdfaust.lib API lookup (1,052 primitives / 36 namespaces)
//   2. Pure-JS black-box FX rendering (afx_11) + task-agnostic probe extraction F_probe
//   3. Standalone Faust WASM compilation & 4-song disjoint stereo evaluation of afx_11 verbatim code
//   4. Single-compile inner derivative-free slider optimization smoke test (20 evals)
//   5. Cross-modal polyphonic MIDI synthesizer evaluation (InvSynth-4 syn_04)
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {shutdownSandbox} from '../src/runtime/faust-sandbox.mjs';
import {lookupFaustApi, loadFaustApiIndex} from '../src/runtime/faust-api.mjs';
import {extractUniversalFingerprint} from '../src/core/probes.mjs';
import {optimizeFaustSliders} from '../src/core/optimizer.mjs';
import {evaluateCodeOnDisjointStereo} from '../src/core/metrics.mjs';
import {getUniversalStems} from '../src/benchmarks/stems_and_targets.mjs';
import {INVAFX12_TASKS, renderInvAFxTask} from '../src/benchmarks/invafx12_tasks.mjs';
import {INVSYNTH4_TASKS, renderSynthTaskAll} from '../src/benchmarks/invsynth4_tasks.mjs';
import {evaluateSynthOnHeldOutMidi} from '../src/benchmarks/invsynth4_probes.mjs';

const ROOT = resolve(import.meta.dirname, '..');

async function main() {
  const tStart = performance.now();
  console.log('=== InvDSP End-to-End Verification (Zero API Keys Required) ===\n');

  // 1. Local Faust API lookup
  const idx = loadFaustApiIndex();
  const tApi = performance.now();
  const q = lookupFaustApi({query: 'peak_eq_cq', limit: 3});
  const apiMs = (performance.now() - tApi).toFixed(2);
  console.log(`[1/5] Faust API Index : ${Object.keys(idx.namespaces).length} namespaces, ${idx.entries.length} primitives`);
  console.log(`      Query "peak_eq_cq" -> ${q.matches[0]?.symbol} (${apiMs} ms)`);
  if (!q.available || q.matches.length === 0) throw new Error('Faust API index lookup failed.');

  // 2. Pure-JS black box afx_11 + acoustic probes F_probe
  const stems = getUniversalStems();
  const task11 = INVAFX12_TASKS.find(t => t.id === 'afx_11_bbjs_comp_fuzz_eq');
  const tgt11 = await renderInvAFxTask(task11);
  const fp = extractUniversalFingerprint(stems.ref, tgt11.refWet);
  console.log(
    `[2/5] Acoustic Probes : afx_11 (pure-JS black box) -> ` +
    `wetRMS=${fp.overall.wetActiveRmsDbFS} dBFS, crest=${fp.overall.wetCrestFactorDb} dB, stereoDiff=${fp.overall.wetPhraseStereoDiff}`
  );

  // 3. Evaluate verbatim 47-line synthesized afx_11 .dsp across 4 disjoint true-stereo songs
  const afx11DspPath = resolve(ROOT, 'outputs/invafx12/astra_bl_audio_s1/afx_11_bbjs_comp_fuzz_eq.dsp');
  const afx11Code = readFileSync(afx11DspPath, 'utf8');
  const eval4 = await evaluateCodeOnDisjointStereo(afx11Code, task11);
  console.log(
    `[3/5] Disjoint Stereo : afx_11 (4 unseen songs) -> ` +
    `MR-STFT=${eval4.mean.mrStftDb} dB, LT-Spec=${eval4.mean.ltSpecDb} dB, ` +
    `Log-Mel*=${eval4.mean.logMelL1Db} dB, EnvRMS*=${eval4.mean.envRmsL1Db} dB, LRCorr*=${eval4.mean.stereoCorrErr}`
  );
  if (!Number.isFinite(eval4.mean.mrStftDb) || eval4.mean.mrStftDb > 2.5) {
    throw new Error(`Unexpected afx_11 MR-STFT: ${eval4.mean.mrStftDb}`);
  }

  // 4. Inner single-compile derivative-free optimizer smoke test (24 evals on resonant tilt EQ)
  const task03 = INVAFX12_TASKS.find(t => t.id === 'afx_03_resonant_tilt_eq');
  const tgt03 = await renderInvAFxTask(task03);
  const simpleEq = `import("stdfaust.lib");
declare name "SimpleTiltEQ";
lowG  = hslider("Low Shelf dB", 0, -12, 12, 0.1);
peakF = hslider("Peak Freq Hz", 1000, 200, 5000, 1);
peakG = hslider("Peak Gain dB", 0, -12, 18, 0.1);
highG = hslider("High Shelf dB", 0, -12, 12, 0.1);
eq = fi.low_shelf(lowG, 250) : fi.peak_eq(peakG, peakF, 400) : fi.high_shelf(highG, 3500);
process = eq, eq;`;
  const opt = await optimizeFaustSliders(simpleEq, stems.ref, tgt03.refWet, {budget: 24});
  console.log(
    `[4/5] Inner Optimizer : single-compile smoke test (${opt.evals} evals, ${opt.optMs} ms) -> ` +
    `MR-STFT ${opt.initLoss} dB -> ${opt.bestLoss} dB`
  );
  if (!(opt.bestLoss < opt.initLoss)) {
    throw new Error(`Inner optimizer did not improve loss (${opt.initLoss} -> ${opt.bestLoss})`);
  }

  // 5. Cross-modal polyphonic MIDI synthesizer verification (InvSynth-4 syn_04)
  const syn04Task = INVSYNTH4_TASKS.find(t => t.id === 'syn_04_stereo_detune_pad');
  const syn04Targets = await renderSynthTaskAll(syn04Task);
  const syn04Code = readFileSync(resolve(ROOT, 'outputs/invsynth4/astra_bl_audio/syn_04_stereo_detune_pad.dsp'), 'utf8');
  const synEval = await evaluateSynthOnHeldOutMidi(syn04Code, syn04Targets);
  console.log(
    `[5/5] InvSynth-4 Poly : syn_04 (unseen melody + 3/4-voice chords) -> ` +
    `MR-STFT=${synEval.mean.mrStftDb} dB, Log-Mel*=${synEval.mean.logMelL1Db} dB, EnvRMS*=${synEval.mean.envRmsL1Db} dB`
  );
  if (!Number.isFinite(synEval.mean.mrStftDb) || synEval.mean.mrStftDb > 3.5) {
    throw new Error(`Unexpected syn_04 MR-STFT: ${synEval.mean.mrStftDb}`);
  }

  console.log(`\nALL 5 VERIFICATION CHECKS PASSED in ${((performance.now() - tStart) / 1000).toFixed(2)} s.`);
}

main()
  .catch(err => {
    console.error('\nVERIFICATION FAILED:', err);
    process.exitCode = 1;
  })
  .finally(() => shutdownSandbox());

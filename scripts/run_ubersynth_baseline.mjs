// Non-LLM Baseline for InvSynth-4: Fixed-Architecture Subtractive Uber-Synth + C++ Optimizer
// Symmetrical analogue to ST-ITO 540 on InvAFx-12 (same 540 evals/synth, $0 API cost):
// Classic 17-slider polyphonic subtractive synthesizer (3-voice unison saw/pulse/sub-sine +
// key-tracked resonant LPF with ADSR sweep + post-filter tanh drive + Amp ADSR + stereo width).
import {writeFileSync, mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {shutdownSandbox} from '../src/runtime/faust-sandbox.mjs';
import {precomputeEvalBundle} from '../src/core/probes.mjs';
import {INVSYNTH4_TASKS, MIDI_FIT_A, renderSynthTaskAll} from '../src/benchmarks/invsynth4_tasks.mjs';
import {optimizeSynthSliders, evaluateSynthOnHeldOutMidi} from '../src/benchmarks/invsynth4_probes.mjs';

const RESULTS_DIR = resolve(import.meta.dirname, '..', 'results');

export const FIXED_SUBTRACTIVE_SYNTH_FAUST = `
import("stdfaust.lib");
declare name "Fixed Subtractive Uber-Synth";

freq = hslider("freq", 440, 20, 20000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");

waveMix  = hslider("Wave Mix", 0.0, 0.0, 1.0, 0.01);
pw       = hslider("Pulse Width", 0.5, 0.1, 0.5, 0.01);
subMix   = hslider("Sub Sine Mix", 0.0, 0.0, 1.0, 0.01);
detCents = hslider("Unison Cents", 0.0, 0.0, 30.0, 0.05);
width    = hslider("Stereo Width", 0.0, 0.0, 1.0, 0.01);

baseCut  = hslider("Base Cutoff Hz", 1200, 80, 10000, 1);
keyTrk   = hslider("Filter KeyTrack", 0.0, 0.0, 2.0, 0.01);
fEnvHz   = hslider("Filter Env Hz", 2000, 0, 10000, 1);
fDec     = hslider("Filter Decay s", 0.18, 0.01, 1.2, 0.001);
fSus     = hslider("Filter Sustain", 0.15, 0.0, 1.0, 0.01);
q        = hslider("Filter Q", 1.0, 0.5, 8.0, 0.01);
drive    = hslider("Sat Drive", 1.0, 0.5, 6.0, 0.05);

ampAtk   = hslider("Amp Attack s", 0.01, 0.001, 0.5, 0.001);
ampDec   = hslider("Amp Decay s", 0.25, 0.01, 1.5, 0.001);
ampSus   = hslider("Amp Sustain", 0.5, 0.0, 1.0, 0.01);
ampRel   = hslider("Amp Release s", 0.18, 0.01, 1.2, 0.001);
outLvl   = hslider("Output Level", 0.35, 0.05, 1.2, 0.01);

ampEnv  = en.adsr(ampAtk, ampDec, ampSus, ampRel, gate);
filtEnv = en.adsr(0.004, fDec, fSus, ampRel, gate);

ratio = pow(2.0, detCents / 1200.0);
osc(f) = (1.0 - waveMix) * os.sawtooth(f) + waveMix * os.pulsetrain(f, pw) + subMix * os.osc(f);
c = osc(freq);
dn = osc(freq / ratio);
up = osc(freq * ratio);

lIn = 0.4 * c + (0.3 + 0.3 * width) * dn + (0.3 - 0.3 * width) * up;
rIn = 0.4 * c + (0.3 - 0.3 * width) * dn + (0.3 + 0.3 * width) * up;

cut = min(0.45 * ma.SR, max(40.0, baseCut * pow(freq / 440.0, keyTrk) + fEnvHz * filtEnv));
voice(x) = x : fi.resonlp(cut, q, 1.0) : *(drive) : ma.tanh : *(ampEnv * gain * outLvl);
process = voice(lIn), voice(rIn);
`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const budget = Number(process.argv[2]) || 540;
  const outFile = process.argv[3] || `invsynth4_fixed_subtractive_${budget}.json`;
  mkdirSync(RESULTS_DIR, {recursive: true});

  console.log(`=== InvSynth-4 NON-LLM FIXED SUBTRACTIVE UBER-SYNTH BASELINE (budget=${budget} evals/synth, 17 sliders, $0 cost) ===`);
  const rows = [];

  for (const task of INVSYNTH4_TASKS) {
    const rendered = await renderSynthTaskAll(task);
    const fitBundle = precomputeEvalBundle(rendered.fitWet);
    const opt = await optimizeSynthSliders(FIXED_SUBTRACTIVE_SYNTH_FAUST, rendered.fitWet, {
      midiSpec: MIDI_FIT_A,
      budget,
      evalBundle: fitBundle,
    });
    const held = await evaluateSynthOnHeldOutMidi(opt.patchedCode, rendered);
    const rec = {
      baseline: `fixed_subtractive_${budget}`,
      taskId: task.id,
      architecture: task.architecture,
      budget,
      sliderCount: opt.params.length,
      optMs: opt.optMs,
      fitInitMR: opt.initLoss,
      fitBestMR: opt.bestLoss,
      heldOut: held.mean,
      heldOutPerSeq: held.perSeq,
      patchedCode: opt.patchedCode,
    };
    rows.push(rec);
    const m = held.mean;
    console.log(
      `${task.id.padEnd(26)} | fit=${opt.initLoss}->${opt.bestLoss} dB (${(opt.optMs/1000).toFixed(1)}s) | held: MR=${m.mrStftDb} (mel=${held.perSeq[0].mrStftDb}, chd=${held.perSeq[1].mrStftDb}) LT=${m.ltSpecDb} LogMel*=${m.logMelL1Db} MFCC*=${m.mfccL2} Env*=${m.envRmsL1Db} DR*=${m.dynRangeErrDb} LR*=${m.stereoCorrErr}`
    );
  }

  const outPath = resolve(RESULTS_DIR, outFile);
  writeFileSync(outPath, JSON.stringify(rows, null, 2));

  const avg = (k, d3 = false) => {
    const v = rows.reduce((s, x) => s + x.heldOut[k], 0) / rows.length;
    return d3 ? v.toFixed(3) : v.toFixed(2);
  };
  console.log('\n=== FIXED SUBTRACTIVE UBER-SYNTH SUMMARY (4 Synths on Unseen Melody + 3/4-Voice Chords) ===');
  console.log(
    `fixed_subtractive_${budget} | MR=${avg('mrStftDb')} | LT=${avg('ltSpecDb')} | LogMel*=${avg('logMelL1Db')} | MFCC*=${avg('mfccL2')} | Env*=${avg('envRmsL1Db')} | DR*=${avg('dynRangeErrDb')} | LR*=${avg('stereoCorrErr', true)}`
  );
  await shutdownSandbox();
}

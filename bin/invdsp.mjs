#!/usr/bin/env node
// InvDSP Command-Line Interface
// Subcommands:
//   export-probe  Export the canonical 2.8 s 48 kHz stereo excitation probe WAV
//   probe         Extract task-agnostic acoustic descriptors F_probe from dry/wet WAVs
//   fit           Fit an existing Faust .dsp's sliders via single-compile inner optimization (0 API keys)
//   synth         Synthesize standalone editable Faust .dsp code from arbitrary dry/wet WAVs
//   verify        Run the 5-step zero-API-key end-to-end verification suite
import {copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {
  read16BitStereoWav,
  encodeStereoWav,
  renderCandidateOnStem,
  setSandboxBackend,
  getSandboxBackendInfo,
  shutdownSandbox,
} from '../src/runtime/faust-sandbox.mjs';
import {
  SR,
  precomputeEvalBundle,
  evaluateAgainstBundle,
  extractUniversalFingerprint,
} from '../src/core/probes.mjs';
import {optimizeFaustSliders} from '../src/core/optimizer.mjs';
import {
  synthesizeEffect,
  optimizeEffectCMAES,
  buildRegionsForDuration,
} from '../src/core/bilevel.mjs';
import {computeIndependentMetrics} from '../src/core/metrics.mjs';
import {resolveModelConfig, BUILTIN_MODELS} from '../src/llm/client.mjs';

const ROOT = resolve(import.meta.dirname, '..');

function printHelp() {
  console.log(`InvDSP — From Audio to Editable Code (Bi-Level Neuro-Symbolic DSP Synthesis)

Usage:
  invdsp <command> [options]

Commands:
  export-probe  Export the canonical 2.8 s 48 kHz true-stereo excitation WAV
                (feed it through any DAW plugin, VST, or pedal to record your wet.wav)
  probe         Extract task-agnostic acoustic probes F_probe from a dry/wet WAV pair (0 API keys)
  fit           Fit any Faust .dsp template to a dry/wet WAV pair via single-compile
                derivative-free optimization (0 API keys)
  synth         Run full Bi-Level Neuro-Symbolic synthesis on a dry/wet WAV pair -> editable .dsp
  verify        Run the 5-check zero-API-key verification suite

Global Options:
  --backend <wasm|native>   DSP runtime backend (default: env INVDSP_BACKEND or "wasm")
  -h, --help                Show help for a command

Examples:
  invdsp export-probe --out my_probe.wav
  invdsp probe --dry dry.wav --wet wet.wav
  invdsp fit --dsp template.dsp --dry dry.wav --wet wet.wav --out fitted.dsp --budget 180
  invdsp synth --dry dry.wav --wet wet.wav --out recovered.dsp --preset astra_or
  invdsp synth --dry dry.wav --wet wet.wav --out recovered.dsp \\
         --provider openai_compat --base-url http://127.0.0.1:11434/v1 --model qwen2.5-coder --mode text
`);
}

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') {
      flags.help = true;
    } else if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    }
  }
  return flags;
}

async function cmdExportProbe(flags) {
  if (flags.help) {
    console.log('Usage: invdsp export-probe --out <path.wav>\n\nCopies the canonical 2.8 s 48 kHz true-stereo excitation signal (`ref_phrase_stereo.wav`).');
    return;
  }
  const outPath = resolve(flags.out || 'invdsp_probe_2.8s_48k.wav');
  mkdirSync(dirname(outPath), {recursive: true});
  copyFileSync(resolve(ROOT, 'data/stems/ref_phrase_stereo.wav'), outPath);
  console.log(`Exported 2.8 s 48 kHz true-stereo probe -> ${outPath}`);
  console.log('Next step: process this WAV through your black-box effect (DAW/VST/hardware) to record wet.wav,');
  console.log(`then run: invdsp synth --dry ${outPath} --wet wet.wav --out recovered.dsp`);
}

async function cmdProbe(flags) {
  if (flags.help || !flags.dry || !flags.wet) {
    console.log('Usage: invdsp probe --dry <dry.wav> --wet <wet.wav> [--out <probe.json>]');
    return;
  }
  const dry = read16BitStereoWav(resolve(flags.dry));
  const wet = read16BitStereoWav(resolve(flags.wet));
  const frames = Math.min(dry.left.length, wet.left.length);
  const dryClip = {left: dry.left.subarray(0, frames), right: dry.right.subarray(0, frames)};
  const wetClip = {left: wet.left.subarray(0, frames), right: wet.right.subarray(0, frames)};
  const regions = buildRegionsForDuration(frames / SR);
  const fp = extractUniversalFingerprint(dryClip, wetClip, regions);
  const json = JSON.stringify(fp, null, 2);
  if (flags.out) {
    const outPath = resolve(flags.out);
    mkdirSync(dirname(outPath), {recursive: true});
    writeFileSync(outPath, json + '\n', 'utf8');
    console.log(`Wrote acoustic probe report -> ${outPath}`);
  } else {
    console.log(json);
  }
}

async function cmdFit(flags) {
  if (flags.help || !flags.dsp || !flags.dry || !flags.wet) {
    console.log(`Usage: invdsp fit --dsp <template.dsp> --dry <dry.wav> --wet <wet.wav> [options]

Options:
  --out <fitted.dsp>           Save standalone Faust code with fitted slider defaults
  --render-wet <fitted.wav>    Also render the fitted wet audio to WAV
  --optimizer <coord|cmaes>    Derivative-free solver (default: coord)
  --budget <int>               Evaluation budget (default: 180)
  --backend <wasm|native>      DSP backend (default: wasm)`);
    return;
  }
  const code = readFileSync(resolve(flags.dsp), 'utf8');
  const dry = read16BitStereoWav(resolve(flags.dry));
  const wet = read16BitStereoWav(resolve(flags.wet));
  const frames = Math.min(dry.left.length, wet.left.length);
  const dryClip = {left: dry.left.subarray(0, frames), right: dry.right.subarray(0, frames)};
  const wetClip = {left: wet.left.subarray(0, frames), right: wet.right.subarray(0, frames)};
  const budget = Number(flags.budget || 180);
  const optimizer = String(flags.optimizer || 'coord').toLowerCase();
  const info = getSandboxBackendInfo();
  console.log(`Fitting ${flags.dsp} (${optimizer}, budget=${budget}, backend=${info.backend})...`);

  const regions = buildRegionsForDuration(frames / SR);
  const bundle = precomputeEvalBundle(wetClip, {modStartSec: regions.phraseStart, modEndSec: regions.phraseEnd});
  const res = optimizer === 'cmaes'
    ? await optimizeEffectCMAES(code, dryClip, wetClip, {budget, evalBundle: bundle})
    : await optimizeFaustSliders(code, dryClip, wetClip, {budget, evalBundle: bundle, compositeLoss: true});

  const fittedCode = res.patchedCode || code;
  const fittedAudio = res.bestAudio || await renderCandidateOnStem({code: fittedCode, mode: 'effect', left: dryClip.left, right: dryClip.right, durationSec: frames / SR});
  const m = evaluateAgainstBundle(bundle, fittedAudio);
  const indep = computeIndependentMetrics(wetClip, fittedAudio);

  console.log(`Done in ${(res.optMs / 1000).toFixed(2)} s (${res.evals} evals, ${res.params.length} sliders):`);
  console.log(`  MR-STFT : ${res.initLoss} dB -> ${m.mrStftDb} dB | LT-Spec: ${m.ltSpecDb} dB`);
  console.log(`  Unopt*  : Log-Mel*=${indep.logMelL1Db} dB, MFCC*=${indep.mfccL2}, EnvRMS*=${indep.envRmsL1Db} dB, LRCorr*=${indep.stereoCorrErr}`);

  if (flags.out) {
    const outPath = resolve(flags.out);
    mkdirSync(dirname(outPath), {recursive: true});
    writeFileSync(outPath, fittedCode.trim() + '\n', 'utf8');
    console.log(`Saved fitted standalone Faust DSP -> ${outPath}`);
  }
  if (flags['render-wet']) {
    const wavPath = resolve(flags['render-wet']);
    mkdirSync(dirname(wavPath), {recursive: true});
    writeFileSync(wavPath, encodeStereoWav(fittedAudio.left, fittedAudio.right, SR));
    console.log(`Saved rendered wet audio -> ${wavPath}`);
  }
}

async function cmdSynth(flags) {
  if (flags.help || !flags.dry || !flags.wet) {
    console.log(`Usage: invdsp synth --dry <dry.wav> --wet <wet.wav> --out <recovered.dsp> [options]

Model Selection:
  --preset <name>              Builtin preset: ${Object.keys(BUILTIN_MODELS).join(', ')}
  --provider <type>            openrouter | openai | openai_responses | deepseek | openai_compat
  --model <slug>               Model identifier (e.g. openai/gpt-6.3-astra, deepseek-flash, qwen2.5-coder)
  --base-url <url>             Custom OpenAI-compatible base URL (Ollama, vLLM, LM Studio, etc.)
  --api-key <key>              Explicit API key (otherwise read from .env.local / env)
  --mode <audio|text>          bilevel_audio (default if model supports audio) or bilevel_text (audio-blind)
  --no-tools                   Disable local stdfaust.lib lookup tool

Synthesis Hyperparameters:
  --rounds <int>               Outer revision rounds R (default: 3)
  --budget <int>               Inner evaluations B per round (default: 180)
  --seed <int>                 Optimizer RNG seed (default: 1)
  --backend <wasm|native>      DSP backend (default: wasm)
  --render-wet <path.wav>      Also export fitted wet WAV for A/B listening
  --report <path.json>         Save full JSON trace, probes, and metrics`);
    return;
  }

  const dry = read16BitStereoWav(resolve(flags.dry));
  const wet = read16BitStereoWav(resolve(flags.wet));
  const modeStr = String(flags.mode || '').toLowerCase();
  const mode = modeStr === 'text' || modeStr === 'bilevel_text' ? 'bilevel_text' : 'bilevel_audio';

  const modelCfg = resolveModelConfig({
    preset: flags.preset || null,
    provider: flags.provider || null,
    model: flags.model || null,
    baseUrl: flags['base-url'] || null,
    apiKey: flags['api-key'] || null,
    supportsAudio: mode === 'bilevel_text' ? false : null,
    supportsTools: !flags['no-tools'],
    reasoningEffort: flags.reasoning || 'low',
  });

  const info = getSandboxBackendInfo();
  console.log(`InvDSP Bi-Level Synthesis | model=${modelCfg.model} (${modelCfg.provider}) | mode=${mode} | backend=${info.backend}`);
  const result = await synthesizeEffect({
    dry,
    wet,
    modelCfg,
    mode,
    rounds: Number(flags.rounds || 3),
    budget: Number(flags.budget || 180),
    useTools: !flags['no-tools'],
    seed: Number(flags.seed || 1),
    onProgress: ev => {
      if (ev.stage === 'outer_start') console.log(`  [Round ${ev.round}/${ev.rounds}] Proposing Faust topology...`);
      else if (ev.stage === 'compile_repair') console.log(`    -> Compile error; running 1-turn compiler repair...`);
      else if (ev.stage === 'round_failed') console.log(`    -> Round ${ev.round} failed: ${ev.error}`);
      else if (ev.stage === 'round_done') {
        const bh = ev.boundHits?.length ? ` | boundHits=${ev.boundHits.length}` : '';
        console.log(`    -> Fitted ${ev.paramCount} sliders: MR-STFT ${ev.initMrStftDb} -> ${ev.fittedMrStftDb} dB, LT-Spec=${ev.ltSpecDb} dB${bh}`);
      } else if (ev.stage === 'early_stop') {
        console.log(`    -> Early-stop gate satisfied (MR-STFT=${ev.refMetrics.mrStftDb} dB, LT-Spec=${ev.refMetrics.ltSpecDb} dB).`);
      }
    },
  });

  if (!result.compiled || !result.bestCode) {
    console.error('\nSynthesis failed to produce a compiling Faust program.');
    process.exitCode = 1;
    return;
  }

  const outPath = resolve(flags.out || 'recovered_effect.dsp');
  mkdirSync(dirname(outPath), {recursive: true});
  writeFileSync(outPath, result.bestCode.trim() + '\n', 'utf8');

  const frames = Math.min(dry.left.length, wet.left.length);
  const indep = computeIndependentMetrics(
    {left: wet.left.subarray(0, frames), right: wet.right.subarray(0, frames)},
    result.bestAudio,
  );
  console.log(`\nSynthesized standalone Faust DSP -> ${outPath}`);
  console.log(`  Rounds=${result.roundsUsed} | API Lookups=${result.totalApiLookups} | Tokens=${result.totalTok} | Time=${((result.totalLlmMs + result.totalOptMs) / 1000).toFixed(1)} s`);
  console.log(`  Metrics: MR-STFT=${result.refMetrics.mrStftDb} dB, LT-Spec=${result.refMetrics.ltSpecDb} dB, Log-Mel*=${indep.logMelL1Db} dB, EnvRMS*=${indep.envRmsL1Db} dB, LRCorr*=${indep.stereoCorrErr}`);

  if (flags['render-wet']) {
    const wavPath = resolve(flags['render-wet']);
    mkdirSync(dirname(wavPath), {recursive: true});
    writeFileSync(wavPath, encodeStereoWav(result.bestAudio.left, result.bestAudio.right, SR));
    console.log(`Saved fitted wet WAV -> ${wavPath}`);
  }
  if (flags.report) {
    const repPath = resolve(flags.report);
    mkdirSync(dirname(repPath), {recursive: true});
    const {bestAudio, ...serializable} = result;
    writeFileSync(repPath, JSON.stringify({...serializable, independentMetrics: indep}, null, 2) + '\n', 'utf8');
    console.log(`Saved synthesis report -> ${repPath}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (!cmd || cmd === '-h' || cmd === '--help') {
    printHelp();
    return;
  }
  const flags = parseFlags(args.slice(1));
  if (flags.backend) {
    setSandboxBackend(String(flags.backend));
  }

  if (cmd === 'export-probe') await cmdExportProbe(flags);
  else if (cmd === 'probe') await cmdProbe(flags);
  else if (cmd === 'fit') await cmdFit(flags);
  else if (cmd === 'synth') await cmdSynth(flags);
  else if (cmd === 'verify') {
    await import('../scripts/verify_setup.mjs');
    return;
  } else {
    console.error(`Unknown command: ${cmd}\n`);
    printHelp();
    process.exitCode = 1;
  }
}

main()
  .catch(err => {
    console.error('Error:', err.message || err);
    process.exitCode = 1;
  })
  .finally(() => shutdownSandbox());

// InvSynth-4 Runner: Open-Vocabulary MIDI-Audio-to-Polyphonic-Synth-Code Inverse Synthesis
// Tests the EXACT same Bi-Level Neuro-Symbolic paradigm on 4 orthogonal synth architectures:
//   1. syn_01_subtractive_acid  (sawtooth + resonant filter ADSR sweep + drive)
//   2. syn_02_fm_bell_ep        (2-op FM bell/EP + stereo width)
//   3. syn_03_karplus_pluck     (waveguide plucked string)
//   4. syn_04_stereo_detune_pad (stereo detuned triple-saw slow pad + LPF)
// Evaluates standalone playable polyphonic .dsp plugins on TWO unseen MIDI sequences
// (unseen melody + unseen 3/4-voice polyphonic chords) with 5 unoptimized independent metrics!
import {readFileSync, existsSync, mkdirSync, appendFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {
  renderCandidateOnStem,
  encodeStereoWav,
  analyzeStereoBuffer,
  shutdownSandbox,
} from '../src/runtime/faust-sandbox.mjs';
import {lookupFaustApi} from '../src/runtime/faust-api.mjs';
import {SR, precomputeEvalBundle, evaluateAgainstBundle} from '../src/core/probes.mjs';
import {INVSYNTH4_TASKS, MIDI_FIT_A, renderSynthTaskAll} from '../src/benchmarks/invsynth4_tasks.mjs';
import {
  extractSynthFingerprint,
  optimizeSynthSliders,
  evaluateSynthOnHeldOutMidi,
} from '../src/benchmarks/invsynth4_probes.mjs';

const EVAL_DIR = resolve(import.meta.dirname, '..');
const RESULTS_DIR = resolve(EVAL_DIR, 'results');
const round2 = x => Math.round(x * 100) / 100;

for (const name of ['.env', '.env.local']) {
  const p = resolve(EVAL_DIR, name);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]]) continue;
    const val = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (val) process.env[m[1]] = val;
  }
}

const getOrKey = () => process.env.OPENROUTER_API_KEY_BACKUP || process.env.OPENROUTER_API_KEY;

const SYNTH_FAUST_RULES = `Rules:
1. Always \`import("stdfaust.lib");\` and \`declare name "Synth";\` (exact Faust syntax with semicolons). \`process\` MUST have 0 inputs and 2 outputs (stereo polyphonic instrument) using \`ma.SR\`.
2. MUST declare standard MIDI voice controls: \`freq = hslider("freq", 440, 20, 20000, 0.01);\`, \`gain = hslider("gain", 0.5, 0, 1, 0.01);\`, \`gate = button("gate");\` so the host polyphonic allocator plays notes and chords cleanly!
3. Never use Faust reserved keywords (\`exp, ceil, floor, sin, cos, min, max, mod, int, float, mem, process, with\`) or stdfaust 2-letter prefixes (\`db, fi, co, re, de, en, ba, ma, os, si, no, ef, an\`) as variable names, and NEVER write unary \`-min(...)\` (use \`0.0 - min(...)\`).
4. Keep code compact (20–55 lines). Do NOT spend long reasoning ruminating over signatures—use \`lookup_faust_api\` if available, write a clean synthesis topology, and return ONLY one complete \`\`\`faust ... \`\`\` block.`;

const SYS_AUDIO_ONLY = `You are an expert Faust DSP synthesizer engineer reverse-engineering an unknown polyphonic synthesizer from a rendered 3-note MIDI audio clip (C3=130.8Hz 0.05-0.60s, A4=440Hz 0.78-1.42s, E5=659.3Hz 1.58-2.15s at 48 kHz).
Listen carefully to match the synthesis architecture, ADSR envelope, harmonic timbre, brightness evolution, stereo width, and loudness by setting accurate DSP parameters directly (there is NO automated parameter optimizer).
${SYNTH_FAUST_RULES}`;

const SYS_BILEVEL = `You are an expert Faust DSP synthesizer engineer performing symbolic-control-to-audio polyphonic synthesizer synthesis in a bi-level neuro-symbolic loop at 48 kHz:
- YOU choose an appropriate synthesis architecture and expose every key timbre, envelope, filter, and stereo parameter as a uniquely-labeled \`hslider("Unique Label", init, min, max, step)\` with generous, physically sensible bounds (in addition to standard \`freq\`, \`gain\`, \`gate\`).
- A fast headless C++ engine automatically fits ALL your timbre/envelope \`hslider\` controls (keeping \`freq/gain/gate\` driven by MIDI!) to minimize composite MR-STFT + LT-Spec + ModSpec loss against the target synth audio, and returns post-optimization acoustic residuals + saturated slider bounds for topology revision.
- Give every non-MIDI slider a UNIQUE label string (prefer 6–14 clean sliders).
${SYNTH_FAUST_RULES}`;

const CHAT_API_TOOL = [{
  type: 'function',
  function: {
    name: 'lookup_faust_api',
    description: 'Look up exact function namespaces and argument order from local stdfaust.lib (<1 ms).',
    parameters: {
      type: 'object',
      properties: {
        query: {type: 'string'},
        library: {type: 'string'},
        limit: {type: 'integer'},
      },
      required: ['query'],
    },
  },
}];

function extractFaustCode(text) {
  if (!text) return null;
  const m = text.match(/```(?:faust|dsp|c|cpp)?\s*\n([\s\S]*?)```/i);
  if (m) return m[1].trim();
  return /process\s*=/.test(text) ? text.trim() : null;
}

async function callChat(provider, model, messages, {maxTokens, useTools}) {
  const isDs = provider === 'deepseek';
  const url = isDs ? 'https://api.deepseek.com/chat/completions' : 'https://openrouter.ai/api/v1/chat/completions';
  const key = isDs ? process.env.DEEPSEEK_API_KEY : getOrKey();
  const headers = {'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json'};
  if (!isDs) { headers['HTTP-Referer'] = 'https://InvDSP.local/invsynth4'; headers['X-Title'] = 'InvSynth4-ICME'; }

  const t0 = performance.now();
  let ptok = 0, tok = 0, apiLookups = 0;
  for (let step = 0; step < 5; step++) {
    const body = {model, temperature: 0.3, max_tokens: maxTokens, messages};
    if (isDs) body.reasoning_effort = 'low';
    else body.reasoning = {effort: 'low'};
    if (useTools && step < 4) body.tools = CHAT_API_TOOL;

    let json;
    for (let att = 0; att < 3; att++) {
      const res = await fetch(url, {method: 'POST', headers, body: JSON.stringify(body)});
      json = await res.json().catch(() => ({}));
      if (res.ok) break;
      if (att < 2 && (res.status === 429 || res.status >= 500)) {
        await new Promise(r => setTimeout(r, 2000 * (att + 1)));
        continue;
      }
      throw Error(`HTTP ${res.status}: ${JSON.stringify(json).slice(0, 260)}`);
    }
    const msgObj = json.choices?.[0]?.message ?? {};
    ptok += json.usage?.prompt_tokens ?? 0;
    tok += json.usage?.completion_tokens ?? 0;
    const c = msgObj.content ?? '';
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map(p => p.text || '').join('\n') : '';
    const toolCalls = Array.isArray(msgObj.tool_calls) ? msgObj.tool_calls : [];
    if (useTools && toolCalls.length > 0 && step < 4) {
      const aMsg = {role: 'assistant', content: text || '', tool_calls: toolCalls};
      if (msgObj.reasoning_content !== undefined && msgObj.reasoning_content !== null) aMsg.reasoning_content = msgObj.reasoning_content;
      messages.push(aMsg);
      for (const tc of toolCalls) {
        let args = {}; try { args = JSON.parse(tc.function?.arguments || '{}'); } catch {}
        const apiRes = lookupFaustApi({query: args.query ?? '', library: args.library ?? '', limit: Math.min(6, Number(args.limit) || 3)});
        apiLookups++;
        messages.push({role: 'tool', tool_call_id: tc.id, content: JSON.stringify(apiRes)});
      }
      continue;
    }
    messages.push({role: 'assistant', content: text});
    return {text, promptTokens: ptok, completionTokens: tok, apiLookups, latencyMs: Math.round(performance.now() - t0)};
  }
  return {text: '', promptTokens: ptok, completionTokens: tok, apiLookups, latencyMs: Math.round(performance.now() - t0)};
}

async function runSynthJob({spec, task, tgtData, fitBundle, targetFp}) {
  const isAudioOnly = spec === 'astra:audio_only';
  const isBiAudio = spec === 'astra:bilevel_audio';
  const isDsText = spec === 'deepseek:bilevel_text';
  const provider = isDsText ? 'deepseek' : 'openrouter';
  const model = isDsText ? (process.env.DEEPSEEK_MODEL || 'deepseek-flash') : 'openai/gpt-6.3-astra';
  const maxTokens = isDsText ? 16384 : 3000;
  const useTools = true;
  const useParamOpt = !isAudioOnly;
  const useAudio = isAudioOnly || isBiAudio;

  let sys = isAudioOnly ? SYS_AUDIO_ONLY : SYS_BILEVEL;
  if (useTools) sys += '\nYou have `lookup_faust_api` connected to local stdfaust.lib. Call it immediately (<1 ms) whenever unsure of a signature.';

  let initUser;
  if (isAudioOnly) {
    initUser = [
      {type: 'text', text: 'Listen carefully to this target polyphonic synthesizer rendered on 3 MIDI notes (C3=130.8Hz 0.05-0.60s, A4=440Hz 0.78-1.42s, E5=659.3Hz 1.58-2.15s). Reverse-engineer the synthesizer in Faust (0-in, 2-out, standard freq/gain/gate) to match its timbre, ADSR envelope, and stereo image as closely as possible.'},
      {type: 'input_audio', input_audio: {data: tgtData.fitWetWav.toString('base64'), format: 'wav'}},
    ];
  } else {
    const txt = `Reverse-engineer the unknown polyphonic synthesizer from this acoustic fingerprint measured on MIDI Sequence A${useAudio ? ' AND the attached target audio clip' : ' (you have NO audio input)'}:\n${JSON.stringify(targetFp, null, 2)}\nPropose a clean polyphonic Faust synthesizer topology (0-in, 2-out, with \`freq\`, \`gain\`, \`gate\` plus uniquely labeled timbre/ADSR/filter/stereo \`hslider\` controls) for our C++ engine optimizer.`;
    initUser = useAudio
      ? [{type: 'text', text: txt}, {type: 'input_audio', input_audio: {data: tgtData.fitWetWav.toString('base64'), format: 'wav'}}]
      : txt;
  }

  const messages = [{role: 'system', content: sys}, {role: 'user', content: initUser}];
  let best = {score: Infinity, code: null, heldOut: null, ref: null};
  let totalPromptTok = 0, totalTok = 0, totalApi = 0, totalLlmMs = 0, totalOptMs = 0;
  const trace = [];

  for (let outer = 1; outer <= 3; outer++) {
    let outcome = null;
    for (let fix = 0; fix < 2; fix++) {
      const llm = await callChat(provider, model, messages, {maxTokens, useTools});
      totalPromptTok += llm.promptTokens ?? 0;
      totalTok += llm.completionTokens; totalApi += llm.apiLookups; totalLlmMs += llm.latencyMs;
      const rawCode = extractFaustCode(llm.text);
      if (!rawCode) {
        messages.push({role: 'user', content: 'No Faust code block found. Return ONLY one complete ```faust ... ``` block.'});
        continue;
      }
      if (useParamOpt) {
        try {
          const opt = await optimizeSynthSliders(rawCode, tgtData.fitWet, {midiSpec: MIDI_FIT_A, budget: 160, evalBundle: fitBundle});
          totalOptMs += opt.optMs;
          const refAudio = await renderCandidateOnStem({code: opt.patchedCode, mode: 'instrument', midiEvents: MIDI_FIT_A.events, durationSec: MIDI_FIT_A.durationSec});
          const mRef = evaluateAgainstBundle(fitBundle, refAudio);
          const evHeld = await evaluateSynthOnHeldOutMidi(opt.patchedCode, tgtData);
          outcome = {code: opt.patchedCode, opt, refAudio, mRef, evHeld};
          break;
        } catch (err) {
          if (fix === 0) messages.push({role: 'user', content: `Faust compilation FAILED:\n${err.message}\nFix and return ONLY the complete \`\`\`faust ... \`\`\` block.`});
          else trace.push({outer, compileErr: String(err.message || err).slice(0, 150)});
        }
      } else {
        try {
          const refAudio = await renderCandidateOnStem({code: rawCode, mode: 'instrument', midiEvents: MIDI_FIT_A.events, durationSec: MIDI_FIT_A.durationSec});
          const mRef = evaluateAgainstBundle(fitBundle, refAudio);
          const evHeld = await evaluateSynthOnHeldOutMidi(rawCode, tgtData);
          outcome = {code: rawCode, opt: null, refAudio, mRef, evHeld};
          break;
        } catch (err) {
          if (fix === 0) messages.push({role: 'user', content: `Faust compilation FAILED:\n${err.message}\nFix and return ONLY the complete \`\`\`faust ... \`\`\` block.`});
          else trace.push({outer, compileErr: String(err.message || err).slice(0, 150)});
        }
      }
    }
    if (!outcome || !outcome.evHeld.compiled || !outcome.evHeld.finite) continue;

    const {code, opt, refAudio, mRef, evHeld} = outcome;
    const score = mRef.mrStftDb + 0.45 * mRef.ltSpecDb + 0.25 * mRef.modErr;
    trace.push({
      outer,
      paramCount: opt ? opt.params.length : null,
      initMrStftDb: opt ? opt.initLoss : mRef.mrStftDb,
      refMrStftDb: mRef.mrStftDb,
      heldOutMrStftDb: evHeld.mean.mrStftDb,
      heldOutLogMelDb: evHeld.mean.logMelL1Db,
      heldOutEnvDb: evHeld.mean.envRmsL1Db,
    });
    if (score < best.score) best = {score, code, heldOut: evHeld.mean, ref: mRef};
    if (mRef.mrStftDb <= 3.0 && mRef.ltSpecDb <= 2.2) break;

    if (outer < 3) {
      const candWav = encodeStereoWav(refAudio.left, refAudio.right, SR);
      if (isAudioOnly) {
        const cSt = analyzeStereoBuffer(refAudio.left, refAudio.right);
        messages.push({
          role: 'user',
          content: [
            {type: 'text', text: `Round ${outer} compiled. MR-STFT error = ${mRef.mrStftDb} dB (candidate rms=${cSt.rmsDbFS} dBFS, target=${targetFp.overall.rmsDbFS} dBFS, stereoDiff=[${cSt.stereoDiffRatio}, ${targetFp.overall.stereoDiffRatio}]). Listen to target synth (first) vs your synth (second) and return ONLY an improved \`\`\`faust ... \`\`\` block.`},
            {type: 'input_audio', input_audio: {data: tgtData.fitWetWav.toString('base64'), format: 'wav'}},
            {type: 'input_audio', input_audio: {data: candWav.toString('base64'), format: 'wav'}},
          ],
        });
      } else {
        const candFp = extractSynthFingerprint(refAudio);
        const fbTxt = `Outer Round ${outer} complete. Inner C++ optimizer fitted ${opt.params.length} synth sliders (${opt.evals} evals): MR-STFT ${opt.initLoss} -> ${mRef.mrStftDb} dB (LT-Spec=${mRef.ltSpecDb} dB).\n\nFitted sliders:\n${JSON.stringify(opt.sliderSummary, null, 2)}\n\nCandidate vs Target A4 envelope/harmonics/stereo:\n- Cand A4 env: ${JSON.stringify(candFp.perNoteEnvelopeAndTimbre.A4)}\n- Target A4 env: ${JSON.stringify(targetFp.perNoteEnvelopeAndTimbre.A4)}\n- Cand A4 attack harmonics: ${JSON.stringify(candFp.a4AttackHarmonics)}\n- Target A4 attack harmonics: ${JSON.stringify(targetFp.a4AttackHarmonics)}\n- Overall stereoDiff [cand, tgt]: [${candFp.overall.stereoDiffRatio}, ${targetFp.overall.stereoDiffRatio}], lrCorr: [${candFp.overall.lrCorr}, ${targetFp.overall.lrCorr}]\n\nRevise the synthesis topology, excitation/oscillator source, timbre evolution, envelope shaping, stereo routing, or saturated parameter bounds to reduce remaining acoustic residuals, and return ONLY the complete improved \`\`\`faust ... \`\`\` block.`;
        messages.push({
          role: 'user',
          content: useAudio
            ? [{type: 'text', text: fbTxt + '\nAlso listen to target (first) vs fitted candidate (second).'}, {type: 'input_audio', input_audio: {data: tgtData.fitWetWav.toString('base64'), format: 'wav'}}, {type: 'input_audio', input_audio: {data: candWav.toString('base64'), format: 'wav'}}]
            : fbTxt,
        });
      }
    }
  }

  return {
    spec,
    taskId: task.id,
    architecture: task.architecture,
    roundsUsed: trace.length,
    totalPromptTok,
    totalTok,
    totalApiLookups: totalApi,
    totalLlmMs,
    totalOptMs,
    compiled: Boolean(best.heldOut),
    ref: best.ref || {mrStftDb: 999, ltSpecDb: 999},
    heldOut: best.heldOut || {mrStftDb: 999, ltSpecDb: 999, logMelL1Db: 999, mfccL2: 999, envRmsL1Db: 999, dynRangeErrDb: 99, stereoCorrErr: 2},
    trace,
    bestCode: best.code,
  };
}

async function main() {
  if (process.argv.includes('-h') || process.argv.includes('--help')) {
    console.log(`InvSynth-4 Cross-Modal Zero-Hint Polyphonic Synthesizer Runner

Usage:
  node scripts/run_invsynth4.mjs [--specs <s1,s2,...>] [--out <filename.jsonl>]

Options:
  --specs <list>           Comma-separated specs (default: astra:audio_only,deepseek:bilevel_text,astra:bilevel_audio)
  --out <filename.jsonl>   Output JSONL filename inside results/ (default: invsynth4_run.jsonl)
  -h, --help               Show this help message`);
    return;
  }
  mkdirSync(RESULTS_DIR, {recursive: true});
  const outArgIdx = process.argv.indexOf('--out');
  const outName = outArgIdx >= 0 && process.argv[outArgIdx + 1] ? process.argv[outArgIdx + 1] : 'invsynth4_run.jsonl';
  const specsArgIdx = process.argv.indexOf('--specs');
  const specs = specsArgIdx >= 0 && process.argv[specsArgIdx + 1]
    ? process.argv[specsArgIdx + 1].split(',').map(s => s.trim()).filter(Boolean)
    : ['astra:audio_only', 'deepseek:bilevel_text', 'astra:bilevel_audio'];
  const outPath = resolve(RESULTS_DIR, outName);
  writeFileSync(outPath, '');

  const prep = [];
  for (const task of INVSYNTH4_TASKS) {
    const tgtData = await renderSynthTaskAll(task);
    const fitBundle = precomputeEvalBundle(tgtData.fitWet);
    const targetFp = extractSynthFingerprint(tgtData.fitWet);
    prep.push({task, tgtData, fitBundle, targetFp});
  }

  const jobs = [];
  for (const spec of specs) for (const item of prep) jobs.push({spec, ...item});

  console.log(`InvSynth-4 Runner: ${jobs.length} jobs (4 orthogonal synths x 3 conditions), concurrency=2`);
  const results = [];
  let idx = 0;
  const worker = async () => {
    while (idx < jobs.length) {
      const job = jobs[idx++];
      const rec = await runSynthJob(job);
      results.push(rec);
      appendFileSync(outPath, JSON.stringify(rec) + '\n');
      const m = rec.heldOut;
      console.log(
        `[${results.length}/${jobs.length}] ${rec.spec.padEnd(22)} | ${rec.taskId.padEnd(26)} | r=${rec.roundsUsed} api=${rec.totalApiLookups} | heldMR=${m.mrStftDb} LT=${m.ltSpecDb} LogMel=${m.logMelL1Db} MFCC=${m.mfccL2} Env=${m.envRmsL1Db} LRCorr=${m.stereoCorrErr} | (${(rec.totalLlmMs/1000).toFixed(1)}s+${(rec.totalOptMs/1000).toFixed(1)}s)`
      );
    }
  };
  await Promise.all([worker(), worker()]);

  console.log('\n=== INVSYNTH-4 SUMMARY (Unseen Melody + Unseen 3/4-Voice Chords) ===');
  for (const spec of specs) {
    const sub = results.filter(r => r.spec === spec && r.compiled && r.heldOut.mrStftDb < 500);
    const avg = k => sub.length ? round2(sub.reduce((s, r) => s + r.heldOut[k], 0) / sub.length) : 999;
    console.log(`${spec.padEnd(22)} | comp=${sub.length}/4 | MR=${avg('mrStftDb')} | LT=${avg('ltSpecDb')} | LogMel*=${avg('logMelL1Db')} | MFCC*=${avg('mfccL2')} | Env*=${avg('envRmsL1Db')} | DR*=${avg('dynRangeErrDb')}`);
  }
  await shutdownSandbox();
}

main().catch(async err => {
  console.error(err);
  await shutdownSandbox();
  process.exit(1);
});

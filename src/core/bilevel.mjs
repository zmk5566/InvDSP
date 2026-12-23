// Core Bi-Level Neuro-Symbolic Synthesis SDK (`synthesizeEffect`, `optimizeEffectCMAES`).
// Decouples outer discrete Faust DSP topology synthesis from inner single-compile
// derivative-free parameter grounding on arbitrary paired stereo dry/wet audio.
import {performance} from 'node:perf_hooks';
import {
  sandboxPool,
  floatStereoToAudioAsset,
  encodeStereoWav,
  analyzeStereoBuffer,
  renderCandidateOnStem,
} from '../runtime/faust-sandbox.mjs';
import {
  SR,
  REF_REGIONS,
  precomputeEvalBundle,
  evaluateAgainstBundle,
  extractUniversalFingerprint,
  extractResidualDiagnostics,
} from './probes.mjs';
import {optimizeFaustSliders, patchFaustSliderInits} from './optimizer.mjs';
import {minimizeCMAES} from './cmaes.mjs';
import {callModelTurn} from '../llm/client.mjs';

const round2 = x => Math.round(x * 100) / 100;

export function extractFaustCode(text) {
  if (!text) return null;
  const m = text.match(/```(?:faust|dsp|c|cpp)?\s*\n([\s\S]*?)```/i);
  if (m) return m[1].trim();
  return /process\s*=/.test(text) ? text.trim() : null;
}

/**
 * Compute analysis windows for arbitrary dry/wet stereo clip durations.
 * Preserves the exact paper windows (`REF_REGIONS`) for the canonical 2.8 s probe.
 */
export function buildRegionsForDuration(durationSec) {
  if (Math.abs(durationSec - 2.8) <= 0.15) return REF_REGIONS;
  const d = Math.max(0.5, durationSec);
  return {
    burstStart: 0.0,
    burstEnd: Math.min(0.45, d * 0.25),
    tailStart: Math.min(0.48, d * 0.28),
    tailEnd: Math.min(1.22, d * 0.50),
    phraseStart: Math.min(1.28, d * 0.50),
    phraseEnd: Math.max(0.45, d - 0.02),
  };
}

const FAUST_RULES_BILEVEL = `Rules:
1. Always \`import("stdfaust.lib");\` and \`declare name "Effect";\` (exact Faust syntax with semicolons). \`process\` MUST have exactly 2 inputs and 2 outputs using \`ma.SR\`.
2. Preserve true stereo L/R channel separation (e.g., dual-channel processing \`fx, fx\` or stereo-linked control): NEVER sum stereo inputs to mono unless the dry input is stereo (\`dryPhraseStereoDiff > 0.2\`) and the target explicitly collapses to mono (\`wetPhraseStereoDiff < 0.05\`).
3. Never use Faust reserved keywords (\`exp, ceil, floor, sin, cos, min, max, mod, int, float, mem, process, with\`) or stdfaust 2-letter prefixes (\`db, fi, co, re, de, en, ba, ma, os, si, no, ef, an\`) as variable names, and NEVER write unary \`-min(...)\` (use \`0.0 - min(...)\`).
4. Keep code compact (20-55 lines). Call \`lookup_faust_api\` whenever unsure of a library signature. Expose every continuous degree of freedom as a uniquely-labeled \`hslider("Unique Label", init, min, max, step)\` with generous bounds so the inner derivative-free optimizer can fit exact values. Return ONLY one complete \`\`\`faust ... \`\`\` block.`;

export const SYSTEM_PROMPT_BILEVEL = `You are an expert Faust DSP engineer performing Audio-to-DSP program synthesis in a bi-level neuro-symbolic loop at 48 kHz:
- YOU design the Faust DSP topology, signal ordering, and processing stages, exposing every key parameter as a uniquely-labeled \`hslider("Unique Label", init, min, max, step)\` with physically sensible bounds.
- A fast compiled DSP engine automatically fits ALL your \`hslider\` parameters to minimize composite multi-resolution STFT + long-term spectral + modulation-spectrum loss against the target audio, and returns post-optimization structural residuals + any sliders that hit their min/max bounds so you can revise the topology if needed.
- Do NOT invent effect families contradicted by the measurements (e.g., if \`hasAudibleTail: false\`, do NOT add long feedback delays/reverb; if periodic LFO peaks appear in \`amPeaksHz\` or \`stereoModPeaksHz\`, expose LFO \`rate\`, \`depth\`, and \`phase\` sliders; always preserve true stereo L/R channels unless the target explicitly collapses stereo input to mono).
- Give every slider a UNIQUE label string. Prefer 6-16 clean, well-bounded sliders.
${FAUST_RULES_BILEVEL}`;

function isLogParam(p) {
  return (
    p.min > 0 &&
    p.max / p.min >= 10 &&
    /hz|freq|cut|damp|lp|hp|low|high|time|delay|ms|rate|lfo|q\b/i.test(`${p.label} ${p.address}`)
  );
}

function normToVal(p, u) {
  const c = Math.max(0, Math.min(1, u));
  return isLogParam(p) ? p.min * Math.pow(p.max / p.min, c) : p.min + c * (p.max - p.min);
}

/**
 * Full-covariance CMA-ES single-compile derivative-free optimizer for any Faust effect DSP.
 */
export async function optimizeEffectCMAES(
  code,
  dry,
  target,
  {budget = 540, evalBundle = null, seed = 0x20270540, x0Val = 0.35, sigma0 = 0.30} = {},
) {
  const durSec = dry.left.length / SR;
  const regions = buildRegionsForDuration(durSec);
  const bundle = evalBundle || precomputeEvalBundle(target, {modStartSec: regions.phraseStart, modEndSec: regions.phraseEnd});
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
      p => p.device === 'effect' && Number.isFinite(p.min) && Number.isFinite(p.max) && p.max > p.min,
    );
    if (params.length === 0) {
      throw new Error('No tunable hslider/vslider/nentry parameters found in Faust DSP.');
    }

    const evalU = async uVec => {
      const vals = params.map((p, i) => normToVal(p, uVec[i]));
      const paramEvents = params.map((p, i) => ({time: 0, track: 0, device: 'effect', address: p.address, value: vals[i]}));
      for (let i = 0; i < params.length; i++) {
        await engine.request({op: 'setParam', track: 0, device: 'effect', address: params[i].address, value: vals[i]});
      }
      await engine.request({
        op: 'play',
        events: paramEvents,
        audioClips: [{assetId: 'stem', track: 0, time: 0, duration: frames / SR, offset: 0}],
        position: 0,
        end: frames / SR,
      });
      const left = new Float32Array(frames);
      const right = new Float32Array(frames);
      for (let off = 0; off < frames; off += 16384) {
        const n = Math.min(16384, frames - off);
        const out = await engine.request({op: 'render', frames: n});
        for (let i = 0; i < n; i++) {
          left[off + i] = out.left[i];
          right[off + i] = out.right[i];
        }
      }
      const st = analyzeStereoBuffer(left, right, {activeEnd: Math.round(regions.burstEnd * SR), tailStart: Math.round(regions.tailStart * SR)});
      if (!st.finite || st.peak > 4.0 || st.rmsDbFS < -70) {
        return {loss: 999, mrStftDb: 999, vals, left, right};
      }
      const m = evaluateAgainstBundle(bundle, {left, right});
      return {loss: m.mrStftDb + 0.45 * m.ltSpecDb + 0.35 * m.modErr, mrStftDb: m.mrStftDb, vals, left, right};
    };

    const x0 = params.map(() => x0Val);
    const res = await minimizeCMAES(params.length, evalU, {budget, x0, sigma0, seed});
    return {
      initLoss: round2(res.initEval.mrStftDb),
      bestLoss: round2(res.best.mrStftDb),
      evals: res.evals,
      optMs: Math.round(performance.now() - t0),
      paramCount: params.length,
      params,
      bestVals: res.best.vals,
      bestAudio: {left: res.best.left, right: res.best.right},
      patchedCode: patchFaustSliderInits(code, params, res.best.vals),
    };
  });
}

/**
 * Full Bi-Level Neuro-Symbolic Audio-to-DSP synthesizer for any paired stereo dry/wet recording.
 *
 * @param {object} options
 * @param {{left: Float32Array, right: Float32Array}} options.dry  Dry input stereo buffer (48 kHz)
 * @param {{left: Float32Array, right: Float32Array}} options.wet  Target wet stereo buffer (48 kHz)
 * @param {object} options.modelCfg  Model config from `resolveModelConfig(...)`
 * @param {'bilevel_audio'|'bilevel_text'} [options.mode='bilevel_audio']
 * @param {number} [options.rounds=3]
 * @param {number} [options.budget=180]
 * @param {boolean} [options.useTools=true]
 * @param {number} [options.stopMrStft=2.3]
 * @param {number} [options.stopLtSpec=1.8]
 * @param {number} [options.seed=1]
 * @param {(event: object) => void} [options.onProgress]
 */
export async function synthesizeEffect({
  dry,
  wet,
  modelCfg,
  mode = 'bilevel_audio',
  rounds = 3,
  budget = 180,
  useTools = true,
  stopMrStft = 2.3,
  stopLtSpec = 1.8,
  seed = 1,
  onProgress = null,
}) {
  const frames = Math.min(dry.left.length, wet.left.length);
  const dryClip = {left: dry.left.subarray(0, frames), right: dry.right.subarray(0, frames)};
  const wetClip = {left: wet.left.subarray(0, frames), right: wet.right.subarray(0, frames)};
  const durSec = frames / SR;
  const regions = buildRegionsForDuration(durSec);
  const refBundle = precomputeEvalBundle(wetClip, {modStartSec: regions.phraseStart, modEndSec: regions.phraseEnd});
  const targetFp = extractUniversalFingerprint(dryClip, wetClip, regions);

  const useAudio = mode === 'bilevel_audio' && modelCfg.supportsAudio;
  const dryWav = useAudio ? encodeStereoWav(dryClip.left, dryClip.right, SR) : null;
  const wetWav = useAudio ? encodeStereoWav(wetClip.left, wetClip.right, SR) : null;

  const state = {
    systemPrompt: SYSTEM_PROMPT_BILEVEL,
    messages: [{role: 'system', content: SYSTEM_PROMPT_BILEVEL}],
    prevResponseId: null,
  };

  let totalPromptTok = 0, totalTok = 0, totalReasTok = 0, totalApiLookups = 0;
  let totalLlmMs = 0, totalOptMs = 0;
  const trace = [];
  let best = {composite: Infinity, refMetrics: null, code: null, audio: null};

  const makeAudioBlocks = (text, wavList) => [
    {type: 'text', text},
    ...wavList.map(buf => ({type: 'input_audio', input_audio: {data: buf.toString('base64'), format: 'wav'}})),
  ];

  const fpText = `Target Audio Effect Acoustic Probe Report (active paired dry -> wet, ${durSec.toFixed(2)}s @ 48 kHz):\n` +
    `${JSON.stringify(targetFp, null, 2)}\n\n` +
    `Synthesize a standalone 2-in/2-out Faust DSP program matching this unknown black-box processor. ` +
    `Expose key degrees of freedom as uniquely-labeled hsliders with generous bounds so the inner optimizer can fit exact parameter values. Return ONLY one \`\`\`faust ... \`\`\` block.`;

  let nextUserContent = useAudio
    ? makeAudioBlocks(`${fpText}\nAttached audio: (1) dry input, (2) target wet output.`, [dryWav, wetWav])
    : fpText;

  for (let outer = 1; outer <= rounds; outer++) {
    onProgress?.({stage: 'outer_start', round: outer, rounds});
    const turn = await callModelTurn(modelCfg, state, nextUserContent, {useTools});
    totalPromptTok += turn.promptTokens;
    totalTok += turn.completionTokens;
    totalReasTok += turn.reasoningTokens;
    totalApiLookups += turn.apiLookups;
    totalLlmMs += turn.latencyMs;

    let code = extractFaustCode(turn.text);
    let opt = null;
    let compileErr = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      if (!code) {
        compileErr = 'No ```faust ... ``` code block found in response.';
      } else {
        try {
          opt = await optimizeFaustSliders(code, dryClip, wetClip, {
            budget,
            evalBundle: refBundle,
            compositeLoss: true,
            rngSeed: (0x5eed1234 + seed * 104729 + outer * 97) >>> 0,
          });
          totalOptMs += opt.optMs;
          compileErr = null;
          break;
        } catch (err) {
          compileErr = String(err.message || err).slice(0, 400);
        }
      }
      if (attempt === 0) {
        onProgress?.({stage: 'compile_repair', round: outer, error: compileErr});
        const repairPrompt = `Your Faust code failed compilation or runtime check:\n${compileErr}\n\n` +
          `Fix the syntax/library error (use \`lookup_faust_api\` if unsure of argument order) and return ONLY the corrected \`\`\`faust ... \`\`\` block.`;
        const rep = await callModelTurn(modelCfg, state, repairPrompt, {useTools});
        totalPromptTok += rep.promptTokens;
        totalTok += rep.completionTokens;
        totalReasTok += rep.reasoningTokens;
        totalApiLookups += rep.apiLookups;
        totalLlmMs += rep.latencyMs;
        code = extractFaustCode(rep.text);
      }
    }

    if (!opt) {
      trace.push({round: outer, compiled: false, error: compileErr});
      onProgress?.({stage: 'round_failed', round: outer, error: compileErr});
      nextUserContent = `Round ${outer} failed to compile (${compileErr}). Propose a simpler, clean, valid 2-in/2-out Faust topology and return ONLY a \`\`\`faust ... \`\`\` block.`;
      continue;
    }

    const candCode = opt.patchedCode || code;
    const candAudio = opt.bestAudio || await renderCandidateOnStem({code: candCode, mode: 'effect', left: dryClip.left, right: dryClip.right, durationSec: durSec});
    const refMetrics = evaluateAgainstBundle(refBundle, candAudio);
    const composite = refMetrics.mrStftDb + 0.45 * refMetrics.ltSpecDb + 0.35 * refMetrics.modErr;
    const boundHits = (opt.sliderSummary || []).filter(s => s.boundHit).map(s => `${s.label}=${s.val} (${s.boundHit})`);

    trace.push({
      round: outer,
      compiled: true,
      paramCount: opt.params.length,
      evals: opt.evals,
      initMrStftDb: opt.initLoss,
      fittedMrStftDb: refMetrics.mrStftDb,
      ltSpecDb: refMetrics.ltSpecDb,
      modErr: refMetrics.modErr,
      boundHits,
      optMs: opt.optMs,
    });
    onProgress?.({
      stage: 'round_done',
      round: outer,
      initMrStftDb: opt.initLoss,
      fittedMrStftDb: refMetrics.mrStftDb,
      ltSpecDb: refMetrics.ltSpecDb,
      paramCount: opt.params.length,
      boundHits,
    });

    if (composite < best.composite) {
      best = {composite, refMetrics, code: candCode, audio: candAudio};
    }

    if (refMetrics.mrStftDb <= stopMrStft && refMetrics.ltSpecDb <= stopLtSpec) {
      onProgress?.({stage: 'early_stop', round: outer, refMetrics});
      break;
    }

    if (outer < rounds) {
      const residuals = extractResidualDiagnostics(dryClip, wetClip, candAudio, regions);
      const fbText =
        `Outer Round ${outer} complete. Inner derivative-free optimizer fitted ${opt.params.length} sliders (${opt.evals} evals): ` +
        `MR-STFT ${opt.initLoss} -> ${refMetrics.mrStftDb} dB, LT-Spec=${refMetrics.ltSpecDb} dB, ModErr=${refMetrics.modErr}.\n\n` +
        `Fitted sliders & bound saturation flags:\n${JSON.stringify(opt.sliderSummary, null, 2)}\n\n` +
        `Post-optimization structural residuals (candidate vs target):\n${JSON.stringify(residuals, null, 2)}\n\n` +
        `Revise the topology, missing/wrong stages, stereo routing, or expand any HIT_MIN/HIT_MAX slider bounds to reduce the remaining residuals. Return ONLY the complete improved \`\`\`faust ... \`\`\` block.`;

      if (useAudio) {
        const candWav = encodeStereoWav(candAudio.left, candAudio.right, SR);
        nextUserContent = makeAudioBlocks(`${fbText}\nAttached audio: (1) target wet, (2) fitted candidate wet.`, [wetWav, candWav]);
      } else {
        nextUserContent = fbText;
      }
    }
  }

  return {
    compiled: Boolean(best.code),
    bestCode: best.code,
    refMetrics: best.refMetrics,
    bestAudio: best.audio,
    targetFingerprint: targetFp,
    roundsUsed: trace.length,
    totalPromptTok,
    totalTok,
    totalReasTok,
    totalApiLookups,
    totalLlmMs,
    totalOptMs,
    trace,
  };
}

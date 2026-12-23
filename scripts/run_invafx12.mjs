// Multi-provider InvAFx-12 Benchmark Runner for IEEE ICME 2027
// Supports:
//   - OpenAI Responses API  : gpt-5.3-codex (text-only code specialist + tool calls)
//   - OpenAI Chat API       : gpt-6.3-astra (text-only + tool calls, direct official key)
//   - DeepSeek Direct API   : deepseek-flash (text-only + reasoning + tool calls)
//   - OpenRouter Chat API   : openai/gpt-6.3-astra, google/gemini-3.8-flash (native audio & text)
//
// Evaluates every standalone patched Faust .dsp across:
//   - ref_phrase (in-clip), music_full.wav (held-out #1), music_dynamics.wav (held-out #2)
//   - Primary metric: MR-STFT (dB)
//   - Phase-invariant metrics: LT-Spec (dB), Mod-Err, Stereo-Err
import {readFileSync, existsSync, mkdirSync, appendFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {
  renderCandidateOnStem,
  encodeStereoWav,
  analyzeStereoBuffer,
  setSandboxBackend,
  shutdownSandbox,
} from '../src/runtime/faust-sandbox.mjs';
import {lookupFaustApi} from '../src/runtime/faust-api.mjs';
import {
  SR,
  precomputeEvalBundle,
  evaluateAgainstBundle,
  extractUniversalFingerprint,
  extractResidualDiagnostics,
} from '../src/core/probes.mjs';
import {optimizeFaustSliders} from '../src/core/optimizer.mjs';
import {getUniversalStems} from '../src/benchmarks/stems_and_targets.mjs';
import {INVAFX12_TASKS, renderInvAFxTask} from '../src/benchmarks/invafx12_tasks.mjs';
import {evaluateCodeOnDisjointStereo, getDisjointTargetBundles} from '../src/core/metrics.mjs';

const EVAL_DIR = resolve(import.meta.dirname, '..');
const RESULTS_DIR = resolve(EVAL_DIR, 'results');
const round2 = x => Math.round(x * 100) / 100;

function loadDotEnv() {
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
}
loadDotEnv();

export const MODEL_REGISTRY = {
  codex: {
    id: 'codex',
    provider: 'openrouter',
    model: 'openai/gpt-5.3-codex',
    maxTokens: 3500,
    supportsAudio: false,
    supportsTools: true,
  },
  deepseek: {
    id: 'deepseek',
    provider: 'deepseek',
    model: process.env.DEEPSEEK_MODEL || 'deepseek-flash',
    maxTokens: 16384,
    supportsAudio: false,
    supportsTools: true,
  },
  astra: {
    id: 'astra',
    provider: 'openai_responses',
    model: 'gpt-6.3-astra',
    maxTokens: 3500,
    supportsAudio: true,
    supportsTools: true,
  },
  astra_audio: {
    id: 'astra_audio',
    provider: 'openai_responses',
    model: 'gpt-6.3-astra',
    maxTokens: 3500,
    supportsAudio: true,
    supportsTools: true,
  },
  astra_direct: {
    id: 'astra_direct',
    provider: 'openai_responses',
    model: 'gpt-6.3-astra',
    maxTokens: 3500,
    supportsAudio: true,
    supportsTools: true,
  },
  astra_or: {
    id: 'astra_or',
    provider: 'openrouter',
    model: 'openai/gpt-6.3-astra',
    maxTokens: 3500,
    supportsAudio: true,
    supportsTools: true,
  },
  gemini_flash: {
    id: 'gemini_flash',
    provider: 'openrouter',
    model: 'google/gemini-3.8-flash',
    maxTokens: 6144,
    supportsAudio: true,
    supportsTools: false,
  },
  gemini_tools: {
    id: 'gemini_tools',
    provider: 'openrouter',
    model: 'google/gemini-3.8-flash',
    maxTokens: 6144,
    supportsAudio: true,
    supportsTools: true,
  },
};

const FAUST_RULES_COMMON = `Rules:
1. Always \`import("stdfaust.lib");\` and \`declare name "Effect";\` (exact Faust syntax with semicolons). \`process\` MUST have exactly 2 inputs and 2 outputs using \`ma.SR\`.
2. Preserve true stereo L/R channel separation (e.g., dual-channel processing \`fx, fx\` or stereo-linked control): NEVER sum stereo inputs to mono (\`l+r\` or \`_,_ :> *(0.5)\`) unless the dry input is stereo (\`dryPhraseStereoDiff > 0.2\`) and the target explicitly collapses to mono (\`wetPhraseStereoDiff < 0.05\`).
3. Never use Faust reserved keywords (\`exp, ceil, floor, sin, cos, min, max, mod, int, float, mem, process, with\`) or stdfaust 2-letter prefixes (\`db, fi, co, re, de, en, ba, ma, os, si, no, ef, an\`) as variable names, and NEVER write unary \`-min(...)\` (use \`0.0 - min(...)\`).`;

const FAUST_RULES_DIRECT = `${FAUST_RULES_COMMON}
4. Keep code compact (20–55 lines). Set EVERY parameter and \`hslider\` default value as accurately as possible yourself (there is NO automated parameter optimizer). Call \`lookup_faust_api\` if available whenever unsure of a library signature. Return ONLY one complete \`\`\`faust ... \`\`\` block (no extra prose).`;

const FAUST_RULES_BILEVEL = `${FAUST_RULES_COMMON}
4. Keep code compact (20–55 lines). Do NOT spend long reasoning deliberating over exact Faust library signatures or exact slider values—call \`lookup_faust_api\` if available, write a clean topology with sensible bounds, and let the inner C++ engine optimizer find the exact slider values. Return ONLY one complete \`\`\`faust ... \`\`\` block (no extra prose).`;

const SYS_AUDIO_ONLY = `You are an expert Faust DSP engineer reverse-engineering an unknown stereo audio effect chain from a dry input audio clip and its processed target wet audio clip at 48 kHz.
Listen carefully to match the tonal balance, dynamics, nonlinearities, modulation, stereo imaging, and time/space tail of the target wet audio by setting accurate DSP parameters directly.
${FAUST_RULES_DIRECT}`;

const SYS_BILEVEL = `You are an expert Faust DSP engineer performing Audio-to-DSP program synthesis in a bi-level neuro-symbolic loop at 48 kHz:
- YOU design the Faust DSP topology, signal ordering, and processing stages, exposing every key degree of freedom as a uniquely-labeled \`hslider("Unique Label", init, min, max, step)\` with generous, physically sensible bounds.
- A fast headless C++ engine automatically fits ALL your \`hslider\` parameters to minimize composite multi-resolution STFT + long-term spectral + modulation-spectrum loss against the target audio, and returns post-optimization structural residuals + any sliders that hit their min/max bounds so you can revise the topology if needed.
- Important: Do NOT invent effect families contradicted by the measurements (e.g., if \`hasAudibleTail: false\`, do NOT add long feedback delays/reverb; if periodic LFO peaks appear in \`amPeaksHz\` or \`stereoModPeaksHz\`, expose LFO \`rate\`, \`depth\`, and \`phase\` sliders; always preserve true stereo L/R channels unless the target explicitly collapses stereo input to mono!).
- Give every slider a UNIQUE label string (no duplicate names across groups). Prefer 6–16 clean, well-bounded sliders.
${FAUST_RULES_BILEVEL}`;

const SYS_PROBES_ONLY = `You are an expert Faust DSP engineer reverse-engineering an unknown stereo audio effect chain purely from structured DSP acoustic measurements and candidate-vs-target residual diagnostics at 48 kHz (NO automated parameter optimizer—you must compute and set exact default \`hslider\` init values yourself).
${FAUST_RULES_DIRECT}`;

const CHAT_API_TOOL = [
  {
    type: 'function',
    function: {
      name: 'lookup_faust_api',
      description: 'Look up exact function namespaces, argument order, and usage docs from local stdfaust.lib (<1 ms).',
      parameters: {
        type: 'object',
        properties: {
          query: {type: 'string', description: 'Function name or keywords (e.g. "fi.lowpass", "os.osc", "ba.db2linear").'},
          library: {type: 'string', description: 'Optional namespace prefix (fi, co, re, de, en, ba, ma, os, si, an).'},
          limit: {type: 'integer', description: 'Max matches (1..6, default 3).'},
        },
        required: ['query'],
      },
    },
  },
];

const RESPONSES_API_TOOL = [
  {
    type: 'function',
    name: 'lookup_faust_api',
    description: 'Look up exact function namespaces, argument order, and usage docs from local stdfaust.lib (<1 ms).',
    parameters: {
      type: 'object',
      properties: {
        query: {type: 'string', description: 'Function name or keywords (e.g. "fi.lowpass", "os.osc", "ba.db2linear").'},
        library: {type: 'string', description: 'Optional namespace prefix (fi, co, re, de, en, ba, ma, os, si, an).'},
        limit: {type: 'integer', description: 'Max matches (1..6, default 3).'},
      },
      required: ['query'],
    },
  },
];

function extractFaustCode(text) {
  if (!text) return null;
  const m = text.match(/```(?:faust|dsp|c|cpp)?\s*\n([\s\S]*?)```/i);
  if (m) return m[1].trim();
  return /process\s*=/.test(text) ? text.trim() : null;
}

let openRouterUseBackup = Boolean(process.env.OPENROUTER_API_KEY_BACKUP);
function getOpenRouterKey() {
  if (openRouterUseBackup && process.env.OPENROUTER_API_KEY_BACKUP) {
    return process.env.OPENROUTER_API_KEY_BACKUP;
  }
  return process.env.OPENROUTER_API_KEY_BACKUP || process.env.OPENROUTER_API_KEY;
}

async function fetchJsonRetry(url, headers, body, {isOpenRouter = false} = {}) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const reqHeaders = isOpenRouter
        ? {...headers, Authorization: `Bearer ${getOpenRouterKey()}`}
        : headers;
      const res = await fetch(url, {method: 'POST', headers: reqHeaders, body: JSON.stringify(body)});
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json?.error?.message || JSON.stringify(json).slice(0, 280);
        if (isOpenRouter && res.status === 402 && !openRouterUseBackup && process.env.OPENROUTER_API_KEY_BACKUP) {
          console.log('[OpenRouter] Primary key returned HTTP 402; switching automatically to OPENROUTER_API_KEY_BACKUP.');
          openRouterUseBackup = true;
          lastErr = Error(`HTTP 402 (primary): ${msg}`);
          continue;
        }
        if (res.status === 429 || res.status >= 500) {
          await new Promise(r => setTimeout(r, 2000 * (attempt + 1)));
          lastErr = Error(`HTTP ${res.status}: ${msg}`);
          continue;
        }
        throw Error(`HTTP ${res.status}: ${msg}`);
      }
      return json;
    } catch (err) {
      lastErr = err;
      if (attempt < 2) await new Promise(r => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw lastErr;
}

// Unified multi-provider turn runner with native lookup_faust_api tool loop
async function callModelTurn(modelCfg, state, userContent, {useTools = false, reasoningEffort = 'low'} = {}) {
  const t0 = performance.now();
  let ptok = 0, tok = 0, reasTok = 0, apiLookups = 0;
  const allowTools = useTools && modelCfg.supportsTools;

  if (modelCfg.provider === 'openai_responses') {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw Error('Missing OPENAI_API_KEY');
    const headers = {'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json'};

    // Normalize Chat-style multimodal blocks into OpenAI /v1/responses format
    const toResponsesContent = content => {
      if (typeof content === 'string') return content;
      return content.map(part => {
        if (part.type === 'text') return {type: 'input_text', text: part.text};
        if (part.type === 'input_audio' && part.input_audio?.data) {
          const fmt = part.input_audio.format || 'wav';
          return {type: 'input_audio', audio_url: `data:audio/${fmt};base64,${part.input_audio.data}`};
        }
        return part;
      });
    };

    // Responses API uses `instructions` + incremental `input` items chained via `previous_response_id`
    let input = [{role: 'user', content: toResponsesContent(userContent)}];
    for (let step = 0; step < 5; step++) {
      const body = {
        model: modelCfg.model,
        instructions: state.systemPrompt,
        input,
        reasoning: {effort: reasoningEffort},
        max_output_tokens: modelCfg.maxTokens,
      };
      if (state.prevResponseId) body.previous_response_id = state.prevResponseId;
      if (allowTools && step < 4) body.tools = RESPONSES_API_TOOL;

      const json = await fetchJsonRetry('https://api.openai.com/v1/responses', headers, body);
      state.prevResponseId = json.id;
      ptok += json.usage?.input_tokens ?? 0;
      tok += json.usage?.output_tokens ?? 0;
      reasTok += json.usage?.output_tokens_details?.reasoning_tokens ?? 0;

      const outputs = Array.isArray(json.output) ? json.output : [];
      const toolCalls = outputs.filter(o => o.type === 'function_call');
      if (allowTools && toolCalls.length > 0 && step < 4) {
        input = toolCalls.map(tc => {
          let args = {};
          try { args = JSON.parse(tc.arguments || '{}'); } catch {}
          const apiRes = lookupFaustApi({
            query: args.query ?? '',
            library: args.library ?? '',
            limit: Math.min(6, Number(args.limit) || 3),
          });
          apiLookups++;
          return {type: 'function_call_output', call_id: tc.call_id, output: JSON.stringify(apiRes)};
        });
        continue;
      }
      const textParts = [];
      for (const o of outputs) {
        if (o.type === 'message' && Array.isArray(o.content)) {
          for (const c of o.content) if (c.text) textParts.push(c.text);
        }
      }
      return {
        text: textParts.join('\n'),
        promptTokens: ptok,
        completionTokens: tok,
        reasoningTokens: reasTok,
        apiLookups,
        latencyMs: Math.round(performance.now() - t0),
      };
    }
    return {text: '', promptTokens: ptok, completionTokens: tok, reasoningTokens: reasTok, apiLookups, latencyMs: Math.round(performance.now() - t0)};
  }

  // Chat Completions providers: deepseek, openai_chat, openrouter
  state.messages.push({role: 'user', content: userContent});
  const isDeepseek = modelCfg.provider === 'deepseek';
  const isOpenAiChat = modelCfg.provider === 'openai_chat';
  const url = isDeepseek
    ? 'https://api.deepseek.com/chat/completions'
    : isOpenAiChat
      ? 'https://api.openai.com/v1/chat/completions'
      : 'https://openrouter.ai/api/v1/chat/completions';
  const apiKey = isDeepseek
    ? process.env.DEEPSEEK_API_KEY
    : isOpenAiChat
      ? process.env.OPENAI_API_KEY
      : getOpenRouterKey();
  if (!apiKey) throw Error(`Missing API key for ${modelCfg.provider}`);

  const headers = {'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json'};
  if (modelCfg.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://InvDSP.local/invafx12-icme';
    headers['X-Title'] = 'InvAFx-12-ICME2027';
  }

  for (let step = 0; step < 5; step++) {
    const body = {
      model: modelCfg.model,
      messages: state.messages,
    };
    if (isOpenAiChat) {
      body.max_completion_tokens = modelCfg.maxTokens;
      body.reasoning_effort = reasoningEffort;
    } else if (isDeepseek) {
      body.temperature = 0.3;
      body.max_tokens = modelCfg.maxTokens;
      body.reasoning_effort = reasoningEffort;
    } else {
      // OpenRouter
      body.temperature = 0.3;
      body.max_tokens = modelCfg.maxTokens;
      if (modelCfg.model.includes('astra') || modelCfg.model.includes('codex')) {
        body.reasoning = {effort: reasoningEffort};
      }
    }
    if (allowTools && step < 4) body.tools = CHAT_API_TOOL;

    const json = await fetchJsonRetry(url, headers, body, {isOpenRouter: modelCfg.provider === 'openrouter'});
    const msgObj = json.choices?.[0]?.message ?? {};
    ptok += json.usage?.prompt_tokens ?? 0;
    tok += json.usage?.completion_tokens ?? 0;
    reasTok += json.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
    const c = msgObj.content ?? '';
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map(p => p.text || '').join('\n') : '';
    const toolCalls = Array.isArray(msgObj.tool_calls) ? msgObj.tool_calls : [];

    if (allowTools && toolCalls.length > 0 && step < 4) {
      const aMsg = {role: 'assistant', content: text || '', tool_calls: toolCalls};
      if (msgObj.reasoning_content !== undefined && msgObj.reasoning_content !== null) {
        aMsg.reasoning_content = msgObj.reasoning_content;
      }
      state.messages.push(aMsg);
      for (const tc of toolCalls) {
        let args = {};
        try { args = JSON.parse(tc.function?.arguments || '{}'); } catch {}
        const apiRes = lookupFaustApi({
          query: args.query ?? '',
          library: args.library ?? '',
          limit: Math.min(6, Number(args.limit) || 3),
        });
        apiLookups++;
        state.messages.push({role: 'tool', tool_call_id: tc.id, content: JSON.stringify(apiRes)});
      }
      continue;
    }
    state.messages.push({role: 'assistant', content: text});
    return {
      text,
      promptTokens: ptok,
      completionTokens: tok,
      reasoningTokens: reasTok,
      apiLookups,
      latencyMs: Math.round(performance.now() - t0),
    };
  }
  return {text: '', promptTokens: ptok, completionTokens: tok, reasoningTokens: reasTok, apiLookups, latencyMs: Math.round(performance.now() - t0)};
}

// Standalone evaluation on ref_phrase + 4 GENUINELY DISJOINT TRUE-STEREO (L != R) held-out real music stems
// including ALL 5 strictly unoptimized independent metrics (Log-Mel, MFCC, EnvRMS, DR-Err, Stereo LRCorr)!
async function evaluateStandaloneAll(code, stems, bundles, task) {
  try {
    const refCand = await renderCandidateOnStem({
      code, mode: 'effect', left: stems.ref.left, right: stems.ref.right, durationSec: stems.ref.left.length / SR,
    });
    const mRef = evaluateAgainstBundle(bundles.ref, refCand);
    if (!mRef.finite) {
      return {
        compiled: true,
        finite: false,
        ref: mRef,
        heldOut: {mrStftDb: 999, ltSpecDb: 999, modErr: 999, stereoErr: 9.99, logMelL1Db: 999, mfccL2: 999, envRmsL1Db: 999, dynRangeErrDb: 99, stereoCorrErr: 2.0},
      };
    }
    const disj = await evaluateCodeOnDisjointStereo(code, task);
    if (!disj.compiled || !disj.finite) {
      return {
        compiled: disj.compiled,
        finite: false,
        ref: mRef,
        heldOut: {mrStftDb: 999, ltSpecDb: 999, modErr: 999, stereoErr: 9.99, logMelL1Db: 999, mfccL2: 999, envRmsL1Db: 999, dynRangeErrDb: 99, stereoCorrErr: 2.0},
      };
    }
    return {compiled: true, finite: true, ref: mRef, heldOut: disj.mean, refAudio: refCand};
  } catch (err) {
    return {
      compiled: false,
      finite: false,
      error: String(err.message || err),
      ref: {mrStftDb: 999, ltSpecDb: 999, modErr: 999, stereoErr: 9.99},
      heldOut: {mrStftDb: 999, ltSpecDb: 999, modErr: 999, stereoErr: 9.99, logMelL1Db: 999, mfccL2: 999, envRmsL1Db: 999, dynRangeErrDb: 99, stereoCorrErr: 2.0},
    };
  }
}

async function runSingleJob({modelCfg, condition, task, stems, tgtData, bundles, targetFp, budget, seed = 1}) {
  const isBo3 = condition === 'bilevel_bo3_audio' || condition === 'bilevel_bo3_text';
  const useAudio = condition === 'audio_only' || condition === 'bilevel_audio' || condition === 'bilevel_bo3_audio';
  const useProbes = condition !== 'audio_only';
  const useParamOpt = condition === 'bilevel_text' || condition === 'bilevel_audio' || condition === 'bilevel_r1_only' || isBo3;
  const maxOuter = condition === 'bilevel_r1_only' ? 1 : 3;
  // Give identical lookup_faust_api access across all conditions on models that support tools
  const useTools = modelCfg.supportsTools;

  let sysPrompt = condition === 'audio_only' ? SYS_AUDIO_ONLY : (useParamOpt ? SYS_BILEVEL : SYS_PROBES_ONLY);
  if (useTools) {
    sysPrompt += '\nYou have the `lookup_faust_api` tool connected to local stdfaust.lib. Call it immediately (<1 ms) whenever unsure of a function name or argument order.';
  }
  const state = {
    systemPrompt: sysPrompt,
    messages: [{role: 'system', content: sysPrompt}],
    prevResponseId: null,
  };

  let initUser;
  if (condition === 'audio_only') {
    initUser = [
      {type: 'text', text: 'Listen carefully to the dry input audio (first) and the processed target wet audio (second). Reverse-engineer the stereo audio effect chain in Faust so its default slider settings reproduce the target wet audio as closely as possible.'},
      {type: 'input_audio', input_audio: {data: stems.ref.wav.toString('base64'), format: 'wav'}},
      {type: 'input_audio', input_audio: {data: tgtData.refWetWav.toString('base64'), format: 'wav'}},
    ];
  } else {
    const promptTxt = useParamOpt
      ? `Reverse-engineer the unknown stereo audio effect chain from this universal dry-vs-target DSP acoustic fingerprint${useAudio ? ' AND the provided dry/target WAV pair' : ' (you have NO audio input)'}:\n${JSON.stringify(targetFp, null, 2)}\nPropose a clean Faust DSP topology with uniquely labeled tunable hsliders for our C++ engine optimizer.`
      : `Reverse-engineer the unknown stereo audio effect chain purely from this universal dry-vs-target DSP acoustic fingerprint (you have NO audio input and NO automated parameter optimizer; set accurate hslider default values directly):\n${JSON.stringify(targetFp, null, 2)}`;
    initUser = useAudio
      ? [
          {type: 'text', text: promptTxt},
          {type: 'input_audio', input_audio: {data: stems.ref.wav.toString('base64'), format: 'wav'}},
          {type: 'input_audio', input_audio: {data: tgtData.refWetWav.toString('base64'), format: 'wav'}},
        ]
      : promptTxt;
  }

  let best = {score: Infinity, code: null, evalRes: null};
  let totalPromptTok = 0, totalTok = 0, totalReasTok = 0, totalApi = 0, totalLlmMs = 0, totalOptMs = 0;
  const trace = [];
  let nextUser = initUser;
  const tgtScalar = analyzeStereoBuffer(tgtData.refWet.left, tgtData.refWet.right, {
    activeEnd: Math.round(0.45 * SR), tailStart: Math.round(0.50 * SR),
  });

  for (let outer = 1; outer <= maxOuter; outer++) {
    // Best-of-3 No-Feedback ablation: reset conversation completely each round (zero residual/bound feedback!)
    if (isBo3 && outer > 1) {
      state.messages = [{role: 'system', content: sysPrompt}];
      state.prevResponseId = null;
      nextUser = initUser;
    }
    let roundOutcome = null;
    for (let fixTry = 0; fixTry < 2; fixTry++) {
      const llm = await callModelTurn(modelCfg, state, nextUser, {useTools});
      totalPromptTok += llm.promptTokens ?? 0;
      totalTok += llm.completionTokens;
      totalReasTok += llm.reasoningTokens;
      totalApi += llm.apiLookups;
      totalLlmMs += llm.latencyMs;

      const rawCode = extractFaustCode(llm.text);
      if (!rawCode) {
        nextUser = 'No Faust code block found. Return ONLY one complete ```faust ... ``` block.';
        if (fixTry === 1) trace.push({outer, error: 'no_code'});
        continue;
      }

      if (useParamOpt) {
        try {
          const opt = await optimizeFaustSliders(rawCode, stems.ref, tgtData.refWet, {
            budget,
            evalBundle: bundles.ref,
            compositeLoss: true,
            rngSeed: seed === 1 ? 0x5eed1234 : ((0x5eed1234 ^ Math.imul(seed, 0x9e3779b1)) >>> 0),
          });
          totalOptMs += opt.optMs;
          const ev = await evaluateStandaloneAll(opt.patchedCode, stems, bundles, task);
          roundOutcome = {code: opt.patchedCode, opt, ev};
          break;
        } catch (err) {
          if (fixTry === 0) {
            nextUser = `Faust compilation FAILED:\n${err.message}\nFix the compile error and return ONLY the complete corrected \`\`\`faust ... \`\`\` block.`;
          } else {
            trace.push({outer, compileErr: String(err.message || err).slice(0, 160)});
          }
        }
      } else {
        const ev = await evaluateStandaloneAll(rawCode, stems, bundles, task);
        if (!ev.compiled) {
          if (fixTry === 0) {
            nextUser = `Faust compilation FAILED:\n${ev.error}\nFix the compile error and return ONLY the complete corrected \`\`\`faust ... \`\`\` block.`;
          } else {
            trace.push({outer, compileErr: String(ev.error || '').slice(0, 160)});
          }
          continue;
        }
        roundOutcome = {code: rawCode, opt: null, ev};
        break;
      }
    }

    if (!roundOutcome) continue;
    const {code, opt, ev} = roundOutcome;
    // Composite selection criterion on ref_phrase (purely from reference clip, never peeking at held-out!)
    const refComp = ev.ref.mrStftDb + 0.45 * ev.ref.ltSpecDb + 0.35 * ev.ref.modErr;
    trace.push({
      outer,
      paramCount: opt ? opt.params.length : null,
      initMrStftDb: opt ? opt.initLoss : ev.ref.mrStftDb,
      refMrStftDb: ev.ref.mrStftDb,
      refLtSpecDb: ev.ref.ltSpecDb,
      refModErr: ev.ref.modErr,
      heldOutMrStftDb: ev.heldOut.mrStftDb,
      heldOutLtSpecDb: ev.heldOut.ltSpecDb,
      heldOutModErr: ev.heldOut.modErr,
      heldOutStereoErr: ev.heldOut.stereoErr,
    });

    if (refComp < best.score) {
      best = {score: refComp, code, evalRes: ev};
    }

    // Early stop when clean convergence reached on ref_phrase!
    if (ev.compiled && ev.ref.mrStftDb <= 2.3 && ev.ref.ltSpecDb <= 1.8) break;

    if (outer < maxOuter && !isBo3) {
      const candAudio = opt ? opt.bestAudio : ev.refAudio;
      if (condition === 'audio_only') {
        const cSt = analyzeStereoBuffer(candAudio.left, candAudio.right, {activeEnd: Math.round(0.45 * SR), tailStart: Math.round(0.50 * SR)});
        const candWav = encodeStereoWav(candAudio.left, candAudio.right, SR);
        nextUser = [
          {
            type: 'text',
            text: `Round ${outer} compiled. Multi-res STFT error = ${ev.ref.mrStftDb} dB.\nGlobal summary (cand vs target): rms=[${cSt.rmsDbFS}, ${tgtScalar.rmsDbFS}] dBFS, centroid=[${cSt.spectralCentroidHz}, ${tgtScalar.spectralCentroidHz}] Hz, tailRatio=[${cSt.tailEnergyRatioDb}, ${tgtScalar.tailEnergyRatioDb}] dB, stereoDiff=[${cSt.stereoDiffRatio}, ${tgtScalar.stereoDiffRatio}].\nListen to target (first) vs your candidate (second) and return ONLY an improved \`\`\`faust ... \`\`\` block.`,
          },
          {type: 'input_audio', input_audio: {data: tgtData.refWetWav.toString('base64'), format: 'wav'}},
          {type: 'input_audio', input_audio: {data: candWav.toString('base64'), format: 'wav'}},
        ];
      } else {
        const residuals = extractResidualDiagnostics(stems.ref, tgtData.refWet, candAudio, targetFp);
        const optHeader = opt
          ? `Outer Round ${outer} complete. Inner C++ optimizer fitted your ${opt.params.length} sliders (${opt.evals} evals), changing MR-STFT from ${opt.initLoss} dB to ${ev.ref.mrStftDb} dB (LT-Spec=${ev.ref.ltSpecDb} dB, Mod-Err=${ev.ref.modErr}, Stereo-Err=${ev.ref.stereoErr}).\n\nFitted sliders & bound saturation:\n${JSON.stringify(opt.sliderSummary, null, 2)}\n\n`
          : `Round ${outer} complete: MR-STFT=${ev.ref.mrStftDb} dB, LT-Spec=${ev.ref.ltSpecDb} dB, Mod-Err=${ev.ref.modErr}, Stereo-Err=${ev.ref.stereoErr}.\n\n`;
        const fbTxt = `${optHeader}Post-optimization structural residuals (candidate vs target):\n${JSON.stringify(residuals, null, 2)}\n\nRevise the Faust topology, stage ordering, filter/nonlinearity/modulation/delay/reverb structure, or saturated slider bounds to eliminate the remaining structural mismatch. Return ONLY the complete improved \`\`\`faust ... \`\`\` block.`;
        if (useAudio) {
          const fittedWav = encodeStereoWav(candAudio.left, candAudio.right, SR);
          nextUser = [
            {type: 'text', text: fbTxt + '\nAlso listen to target wet audio (first) vs your best fitted candidate (second).'},
            {type: 'input_audio', input_audio: {data: tgtData.refWetWav.toString('base64'), format: 'wav'}},
            {type: 'input_audio', input_audio: {data: fittedWav.toString('base64'), format: 'wav'}},
          ];
        } else {
          nextUser = fbTxt;
        }
      }
    }
  }

  const finalEv = best.evalRes || {
    compiled: false,
    ref: {mrStftDb: 999, ltSpecDb: 999, modErr: 999, stereoErr: 9.99},
    heldOut: {mrStftDb: 999, ltSpecDb: 999, modErr: 999, stereoErr: 9.99},
  };
  return {
    modelId: modelCfg.id,
    modelSlug: modelCfg.model,
    condition,
    seed,
    taskId: task.id,
    family: task.family,
    isBlackboxNonFaust: task.isBlackboxNonFaust,
    isModulated: task.isModulated,
    roundsUsed: trace.length,
    totalPromptTok,
    totalTok,
    totalReasTok,
    totalApiLookups: totalApi,
    totalLlmMs,
    totalOptMs,
    compiled: finalEv.compiled,
    ref: finalEv.ref,
    heldOut: finalEv.heldOut,
    trace,
    bestCode: best.code,
  };
}

function parseCli(argv) {
  if (argv.includes('-h') || argv.includes('--help')) {
    console.log(`InvAFx-12 Multi-Provider Benchmark Runner

Usage:
  node scripts/run_invafx12.mjs [options]

Options:
  --specs <m1:cond1,...>     Comma-separated modelId:condition specs (default: astra_or:bilevel_audio)
                             Models: ${Object.keys(MODEL_REGISTRY).join(', ')} (or custom via --custom-model)
                             Conditions: bilevel_audio, bilevel_text, audio_only, probes_only,
                                         bilevel_r1_only, bilevel_bo3_nofb
  --custom-model <slug>      Register a custom model under id "custom" (e.g. openai/gpt-4o-audio-preview)
  --provider <type>          Provider for --custom-model: openrouter | openai_chat | openai_responses | deepseek
  --tasks <id1,id2,...>      Subset of InvAFx-12 task IDs (default: all 12 tasks)
  --budget <int>             Inner optimizer evaluations per round (default: 180)
  --concurrency <int>        Parallel jobs (default: 2)
  --seed <int>               Optimizer RNG seed (default: 1)
  --backend <wasm|native>    DSP runtime backend (default: wasm)
  --out <filename.jsonl>     Output JSONL filename inside results/
  --resume                   Resume an interrupted JSONL run
  -h, --help                 Show this help message`);
    process.exit(0);
  }
  const opts = {
    specs: ['astra_or:bilevel_audio'],
    tasks: null,
    budget: 180,
    concurrency: 2,
    seed: 1,
    out: 'invafx12_run.jsonl',
    resume: false,
    customModel: null,
    customProvider: 'openrouter',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--specs') opts.specs = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--tasks') opts.tasks = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--budget') opts.budget = Number(argv[++i]);
    else if (a === '--concurrency') opts.concurrency = Math.max(1, Number(argv[++i]));
    else if (a === '--seed') opts.seed = Number(argv[++i]);
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--resume') opts.resume = true;
    else if (a === '--backend') setSandboxBackend(argv[++i]);
    else if (a === '--custom-model') opts.customModel = argv[++i];
    else if (a === '--provider') opts.customProvider = argv[++i];
  }
  if (opts.customModel) {
    MODEL_REGISTRY.custom = {
      id: 'custom',
      provider: opts.customProvider,
      model: opts.customModel,
      maxTokens: 4096,
      supportsAudio: /audio|astra|gemini/i.test(opts.customModel),
      supportsTools: true,
    };
  }
  return opts;
}

async function main() {
  const opts = parseCli(process.argv.slice(2));
  mkdirSync(RESULTS_DIR, {recursive: true});
  const outPath = resolve(RESULTS_DIR, opts.out);

  const doneKeys = new Set();
  const priorResults = [];
  if (opts.resume && existsSync(outPath)) {
    for (const line of readFileSync(outPath, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const rec = JSON.parse(line);
      doneKeys.add(`${rec.modelId}:${rec.condition}:${rec.taskId}`);
      priorResults.push(rec);
    }
    console.log(`Resuming from ${outPath}: ${doneKeys.size} completed jobs skipped.`);
  } else {
    writeFileSync(outPath, '');
  }

  const stems = getUniversalStems();
  const tasks = opts.tasks ? INVAFX12_TASKS.filter(t => opts.tasks.includes(t.id)) : INVAFX12_TASKS;

  // Pre-render targets & precompute eval bundles (including 4 disjoint true-stereo stems!)
  const prepByTask = new Map();
  for (const task of tasks) {
    const tgtData = await renderInvAFxTask(task);
    const bundles = {
      ref: precomputeEvalBundle(tgtData.refWet, {modStartSec: 1.28, modEndSec: 2.78}),
    };
    await getDisjointTargetBundles(task);
    const targetFp = extractUniversalFingerprint(stems.ref, tgtData.refWet);
    prepByTask.set(task.id, {task, tgtData, bundles, targetFp});
  }

  const jobs = [];
  for (const spec of opts.specs) {
    const [modelId, condition] = spec.split(':');
    const modelCfg = MODEL_REGISTRY[modelId];
    if (!modelCfg) throw Error(`Unknown modelId: ${modelId}`);
    for (const task of tasks) {
      const key = `${modelId}:${condition}:${task.id}`;
      if (doneKeys.has(key)) continue;
      jobs.push({modelCfg, condition, ...prepByTask.get(task.id)});
    }
  }

  console.log(`InvAFx-12 Runner: ${jobs.length} jobs queued (budget=${opts.budget}, concurrency=${opts.concurrency}, out=${opts.out})`);
  const results = [...priorResults];
  let idx = 0, completedNow = 0;

  const worker = async () => {
    while (idx < jobs.length) {
      const job = jobs[idx++];
      try {
        const rec = await runSingleJob({...job, stems, budget: opts.budget, seed: opts.seed});
        results.push(rec);
        completedNow++;
        appendFileSync(outPath, JSON.stringify(rec) + '\n');
        console.log(
          `[${completedNow}/${jobs.length}] ${(rec.modelId + ':' + rec.condition).padEnd(26)} | ${rec.taskId.padEnd(28)} | r=${rec.roundsUsed} api=${rec.totalApiLookups} | disjMR=${rec.heldOut.mrStftDb} LT=${rec.heldOut.ltSpecDb} LogMel=${rec.heldOut.logMelL1Db} MFCC=${rec.heldOut.mfccL2} Env=${rec.heldOut.envRmsL1Db} LRCorr=${rec.heldOut.stereoCorrErr} | tok=${rec.totalTok} (${(rec.totalLlmMs/1000).toFixed(1)}s+${(rec.totalOptMs/1000).toFixed(1)}s)`
        );
      } catch (err) {
        console.error(`JOB ERROR ${job.modelCfg.id}:${job.condition}:${job.task.id}:`, err.message);
      }
    }
  };
  await Promise.all(Array.from({length: opts.concurrency}, worker));

  console.log('\n=== SUMMARY BY MODEL:CONDITION (4 Disjoint True-Stereo Real Music Stems) ===');
  for (const spec of opts.specs) {
    const [mId, cond] = spec.split(':');
    const sub = results.filter(r => r.modelId === mId && r.condition === cond);
    if (!sub.length) continue;
    const okSub = sub.filter(r => r.compiled && r.heldOut.mrStftDb < 500);
    const avg = (arr, fn) => arr.length ? round2(arr.reduce((s, x) => s + fn(x), 0) / arr.length) : 999;
    const avg3 = (arr, fn) => arr.length ? (arr.reduce((s, x) => s + fn(x), 0) / arr.length).toFixed(3) : '9.999';
    console.log(
      `${spec.padEnd(26)} | comp=${okSub.length}/${sub.length} | MR=${avg(okSub, x => x.heldOut.mrStftDb)} | LT=${avg(okSub, x => x.heldOut.ltSpecDb)} | LogMel=${avg(okSub, x => x.heldOut.logMelL1Db)} | MFCC=${avg(okSub, x => x.heldOut.mfccL2)} | Env=${avg(okSub, x => x.heldOut.envRmsL1Db)} | LRCorr=${avg3(okSub, x => x.heldOut.stereoCorrErr)}`
    );
  }
  await shutdownSandbox();
}

main().catch(async err => {
  console.error(err);
  await shutdownSandbox();
  process.exit(1);
});

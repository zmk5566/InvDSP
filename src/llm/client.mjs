// Unified multi-provider LLM client with native `lookup_faust_api` tool calling.
// Supports:
//   - openrouter       : https://openrouter.ai/api/v1/chat/completions
//   - openai_chat      : https://api.openai.com/v1/chat/completions
//   - openai_responses : https://api.openai.com/v1/responses
//   - deepseek         : https://api.deepseek.com/chat/completions
//   - openai_compat    : Any custom OpenAI-compatible server (Ollama, vLLM, LM Studio, etc.)
import {existsSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {lookupFaustApi} from '../runtime/faust-api.mjs';

const ROOT = resolve(import.meta.dirname, '../..');

export function loadEnvFiles(searchDirs = [process.cwd(), ROOT]) {
  const seen = new Set();
  for (const dir of searchDirs) {
    const abs = resolve(dir);
    if (seen.has(abs)) continue;
    seen.add(abs);
    for (const name of ['.env', '.env.local']) {
      const p = resolve(abs, name);
      if (!existsSync(p)) continue;
      for (const line of readFileSync(p, 'utf8').split('\n')) {
        const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
        if (!m || process.env[m[1]]) continue;
        const val = m[2].replace(/^(['"])(.*)\1$/, '$2');
        if (val) process.env[m[1]] = val;
      }
    }
  }
}

export const CHAT_API_TOOL = [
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

export const RESPONSES_API_TOOL = [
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

export const BUILTIN_MODELS = {
  astra_or: {
    id: 'astra_or',
    provider: 'openrouter',
    model: 'openai/gpt-6.3-astra',
    maxTokens: 3500,
    supportsAudio: true,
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
  gemini_tools: {
    id: 'gemini_tools',
    provider: 'openrouter',
    model: 'google/gemini-3.8-flash',
    maxTokens: 6144,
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
};

export function resolveModelConfig({
  preset = null,
  provider = null,
  model = null,
  baseUrl = null,
  apiKey = null,
  supportsAudio = null,
  supportsTools = true,
  maxTokens = 4096,
  temperature = 0.3,
  reasoningEffort = 'low',
} = {}) {
  loadEnvFiles();
  if (preset && BUILTIN_MODELS[preset]) {
    const base = BUILTIN_MODELS[preset];
    return {
      ...base,
      provider: provider || base.provider,
      model: model || base.model,
      baseUrl: baseUrl || base.baseUrl || null,
      apiKey: apiKey || null,
      supportsAudio: supportsAudio !== null ? Boolean(supportsAudio) : base.supportsAudio,
      supportsTools: supportsTools !== null ? Boolean(supportsTools) : base.supportsTools,
      maxTokens: maxTokens || base.maxTokens,
      temperature,
      reasoningEffort,
    };
  }
  const resolvedProvider = provider || (baseUrl || process.env.LOCAL_LLM_BASE_URL ? 'openai_compat' : 'openrouter');
  const resolvedModel = model || process.env.LOCAL_LLM_MODEL || 'openai/gpt-6.3-astra';
  return {
    id: `${resolvedProvider}:${resolvedModel}`,
    provider: resolvedProvider,
    model: resolvedModel,
    baseUrl: baseUrl || (resolvedProvider === 'openai_compat' ? process.env.LOCAL_LLM_BASE_URL : null),
    apiKey: apiKey || null,
    supportsAudio: supportsAudio !== null ? Boolean(supportsAudio) : /audio|astra|gemini/i.test(resolvedModel),
    supportsTools: Boolean(supportsTools),
    maxTokens,
    temperature,
    reasoningEffort,
  };
}

async function fetchJsonRetry(url, headers, body, maxAttempts = 4) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 180000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      const txt = await res.text();
      if (!res.ok) {
        if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
          await new Promise(r => setTimeout(r, 1500 * attempt));
          continue;
        }
        throw new Error(`HTTP ${res.status}: ${txt.slice(0, 400)}`);
      }
      return JSON.parse(txt);
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < maxAttempts) await new Promise(r => setTimeout(r, 1500 * attempt));
    }
  }
  throw lastErr;
}

export async function callModelTurn(modelCfg, state, userContent, {useTools = true} = {}) {
  const t0 = performance.now();
  let ptok = 0, tok = 0, reasTok = 0, apiLookups = 0;
  const allowTools = Boolean(useTools && modelCfg.supportsTools);
  const reasoningEffort = modelCfg.reasoningEffort || 'low';
  const temp = modelCfg.temperature ?? 0.3;

  if (modelCfg.provider === 'openai_responses') {
    const apiKey = modelCfg.apiKey || process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error('Missing OPENAI_API_KEY (set in .env.local or pass --api-key).');
    const headers = {'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json'};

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

    let input = [{role: 'user', content: toResponsesContent(userContent)}];
    for (let step = 0; step < 5; step++) {
      const body = {
        model: modelCfg.model,
        instructions: state.systemPrompt,
        input,
        reasoning: {effort: reasoningEffort},
        max_output_tokens: modelCfg.maxTokens || 3500,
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

  // Chat Completions providers: openrouter, openai_chat, deepseek, openai_compat
  state.messages.push({role: 'user', content: userContent});
  let url;
  let apiKey;
  if (modelCfg.provider === 'deepseek') {
    const base = (modelCfg.baseUrl || process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '');
    url = `${base}/chat/completions`;
    apiKey = modelCfg.apiKey || process.env.DEEPSEEK_API_KEY;
  } else if (modelCfg.provider === 'openai_chat' || modelCfg.provider === 'openai') {
    const base = (modelCfg.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
    url = `${base}/chat/completions`;
    apiKey = modelCfg.apiKey || process.env.OPENAI_API_KEY;
  } else if (modelCfg.provider === 'openai_compat') {
    const base = (modelCfg.baseUrl || process.env.LOCAL_LLM_BASE_URL || 'http://127.0.0.1:11434/v1').replace(/\/$/, '');
    url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    apiKey = modelCfg.apiKey || process.env.LOCAL_LLM_API_KEY || 'local-no-key';
  } else {
    url = 'https://openrouter.ai/api/v1/chat/completions';
    apiKey = modelCfg.apiKey || process.env.OPENROUTER_API_KEY;
  }
  if (!apiKey) {
    throw new Error(`Missing API key for provider "${modelCfg.provider}". Configure .env.local or pass --api-key.`);
  }

  const headers = {'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json'};
  if (modelCfg.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://github.com/zmk5566/InvDSP';
    headers['X-Title'] = 'InvDSP';
  }

  for (let step = 0; step < 5; step++) {
    const body = {
      model: modelCfg.model,
      messages: state.messages,
      temperature: temp,
      max_tokens: modelCfg.maxTokens || 4096,
    };
    if (modelCfg.provider === 'deepseek') {
      body.reasoning_effort = reasoningEffort;
    } else if (modelCfg.provider === 'openrouter' && /astra|codex/i.test(modelCfg.model)) {
      body.reasoning = {effort: reasoningEffort};
    }
    if (allowTools && step < 4) body.tools = CHAT_API_TOOL;

    const json = await fetchJsonRetry(url, headers, body);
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

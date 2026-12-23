// Example 2 (Programmatic SDK): Synthesize standalone editable Faust DSP code from
// ANY paired dry/wet stereo 48 kHz WAV recording using any LLM provider (OpenRouter,
// OpenAI, DeepSeek, or local Ollama/vLLM via `provider: 'openai_compat'`).
//
// Run (after copying .env.example -> .env.local and setting an API key):
//   node examples/02_synthesize_custom_audio.mjs dry.wav wet.wav recovered.dsp
import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {
  synthesizeEffect,
  resolveModelConfig,
  read16BitStereoWav,
  encodeStereoWav,
  SR,
  shutdownSandbox,
} from '../src/index.mjs';

async function main() {
  const [dryPath, wetPath, outPath = 'recovered_effect.dsp'] = process.argv.slice(2);
  if (!dryPath || !wetPath) {
    console.log('Usage: node examples/02_synthesize_custom_audio.mjs <dry.wav> <wet.wav> [out.dsp]');
    console.log('Tip: export the canonical 2.8 s probe first via `npx invdsp export-probe --out probe.wav`.');
    return;
  }

  const dry = read16BitStereoWav(resolve(dryPath));
  const wet = read16BitStereoWav(resolve(wetPath));

  // Swap `preset` or configure `provider: 'openai_compat', baseUrl: 'http://127.0.0.1:11434/v1', model: '...'`
  const modelCfg = resolveModelConfig({
    preset: process.env.OPENAI_API_KEY ? 'astra' : process.env.DEEPSEEK_API_KEY ? 'deepseek' : 'astra_or',
  });

  const result = await synthesizeEffect({
    dry,
    wet,
    modelCfg,
    mode: modelCfg.supportsAudio ? 'bilevel_audio' : 'bilevel_text',
    rounds: 3,
    budget: 180,
    onProgress: ev => console.log('[InvDSP]', ev),
  });

  if (!result.compiled) {
    throw new Error('Synthesis failed to produce a compiling Faust program.');
  }

  writeFileSync(resolve(outPath), result.bestCode.trim() + '\n', 'utf8');
  writeFileSync(resolve(outPath.replace(/\.dsp$/, '_fitted.wav')), encodeStereoWav(result.bestAudio.left, result.bestAudio.right, SR));
  console.log(`Saved standalone editable DSP -> ${outPath} (MR-STFT=${result.refMetrics.mrStftDb} dB)`);
}

main().finally(() => shutdownSandbox());

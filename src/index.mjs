// Public SDK entry point for InvDSP.
export {
  synthesizeEffect,
  optimizeEffectCMAES,
  extractFaustCode,
  buildRegionsForDuration,
  SYSTEM_PROMPT_BILEVEL,
} from './core/bilevel.mjs';

export {optimizeFaustSliders, patchFaustSliderInits} from './core/optimizer.mjs';
export {minimizeCMAES} from './core/cmaes.mjs';
export {
  SR,
  REF_REGIONS,
  precomputeEvalBundle,
  evaluateAgainstBundle,
  extractUniversalFingerprint,
  extractResidualDiagnostics,
} from './core/probes.mjs';
export {evaluateCodeOnDisjointStereo, computeIndependentMetrics} from './core/metrics.mjs';
export {
  sandboxPool,
  verifyDspDraft,
  renderCandidateOnStem,
  analyzeStereoBuffer,
  read16BitStereoWav,
  encodeStereoWav,
  floatStereoToAudioAsset,
  shutdownSandbox,
  getSandboxBackendInfo,
} from './runtime/faust-sandbox.mjs';
export {lookupFaustApi, loadFaustApiIndex} from './runtime/faust-api.mjs';
export {resolveModelConfig, callModelTurn, loadEnvFiles, BUILTIN_MODELS} from './llm/client.mjs';

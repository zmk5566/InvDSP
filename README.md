# InvDSP: From Audio to Editable Code

**Bi-Level Neuro-Symbolic Synthesis of Audio DSP Programs**

[![arXiv:2612.38842](https://img.shields.io/badge/arXiv-2612.38842-B31B1B?style=flat-square)](https://arxiv.org/abs/2612.38842)
[![Paper PDF](https://img.shields.io/badge/Paper-PDF-1E6B5E?style=flat-square)](https://arxiv.org/pdf/2612.38842)
[![Live Demo & 24 WASM Plugins](https://img.shields.io/badge/Live%20Demo-24%20WASM%20Plugins-9A6F08?style=flat-square)](https://zmk5566.github.io/InvDSP/)
[![License: MIT](https://img.shields.io/badge/License-MIT-4B5563?style=flat-square)](LICENSE)

> **Zhengyang Ma** · The Hong Kong University of Science and Technology (`zmaaf@connect.ust.hk`)

<p align="center">
  <img src="assets/fig1_architecture.png" width="96%" alt="InvDSP Bi-Level Neuro-Symbolic Architecture"/>
</p>

**InvDSP** is a training-free **Bi-Level Neuro-Symbolic** framework and CLI/SDK that reverse-engineers unknown black-box audio processors from active paired dry/wet recordings into **standalone, real-time, human-editable DSP source code** (instantiated in [Faust](https://faust.grame.fr/) and directly compilable to C++, VST, or WebAssembly):

- **Outer Loop (Discrete Symbolic Architect):** An off-the-shelf LLM/MLLM proposes editable DSP signal graphs and bounded control ranges from task-agnostic acoustic probes ($\mathcal{F}_{\text{probe}}$), optional raw audio, and a `<1 ms` local `stdfaust.lib` API lookup (1,052 primitives across 36 namespaces).
- **Inner Loop (Single-Compile Derivative-Free Grounding):** Compiles each candidate graph **once** and fits its continuous sliders without gradients via Coarse-to-Fine Pattern Search + Adaptive Sparse $(1+1)$-ES (or full-covariance CMA-ES) over a phase-tolerant spectral–modulation loss ($\mathcal{L}_{\text{MR-STFT}} + \lambda_{\text{LT}}\mathcal{L}_{\text{LT}} + \lambda_{\text{Mod}}\mathcal{L}_{\text{Mod}}$), returning compact structural residuals ($\mathcal{R}_r$) and bound-saturation flags ($\mathcal{B}_r$) for targeted outer revision.
- **Interactive Listening & Live Editing:** Explore **112 true-stereo audio comparisons** and **24 live browser-executable Faust WebAssembly plugins** (12 multimodal `BL-Audio` + 12 audio-blind `DeepSeek-Flash BL-Text`) at **[https://zmk5566.github.io/InvDSP/](https://zmk5566.github.io/InvDSP/)**.

---

## Quickstart & CLI (`invdsp`)

InvDSP works out of the box on macOS, Linux, and Windows (Node.js >= 18) via the zero-install `@grame/faustwasm` offline runtime and a bundled 1,052-primitive `stdfaust.lib` index, with an optional **native C++17 `libfaust` LLVM-JIT accelerator** (`native/`) for 5–10x faster inner optimization.

### 1. Install & Verify (Zero API Keys Required)

```bash
git clone https://github.com/zmk5566/InvDSP.git
cd InvDSP
npm install
npm run verify
```

`npm run verify` runs 5 automated end-to-end checks in ~3.5 seconds:
1. `<1 ms` local `stdfaust.lib` API lookup (`1,052` primitives / `36` namespaces);
2. Pure-JS black-box target rendering (`afx_11_bbjs_comp_fuzz_eq`) and acoustic probe extraction ($\mathcal{F}_{\text{probe}}$);
3. Disjoint true-stereo evaluation of the verbatim 47-line synthesized `afx_11` Faust program (`outputs/invafx12/astra_bl_audio_s1/afx_11_bbjs_comp_fuzz_eq.dsp`) across all 4 unseen songs;
4. Single-compile inner derivative-free parameter optimization smoke test;
5. Polyphonic MIDI synthesizer rendering and evaluation on unseen melody & 3-/4-voice chords (`InvSynth-4`).

### 2. Reverse-Engineer Your Own Audio Processor (CLI)

Use the `invdsp` CLI (`npx invdsp` or `node bin/invdsp.mjs`) to reverse-engineer **any** external VST, DAW chain, JS/Python black box, or hardware pedal:

```bash
# Step A: Export the canonical 2.8 s 48 kHz true-stereo excitation signal
node bin/invdsp.mjs export-probe --out probe.wav
# -> Process `probe.wav` through your plugin/pedal and bounce `wet.wav` (48 kHz 16-bit stereo)

# Step B (Zero API Keys): Inspect acoustic probes F_probe
node bin/invdsp.mjs probe --dry probe.wav --wet wet.wav

# Step C (Zero API Keys): Fit any existing Faust .dsp template to your audio
node bin/invdsp.mjs fit \
  --dsp template.dsp --dry probe.wav --wet wet.wav \
  --optimizer coord --budget 180 \
  --out fitted.dsp --render-wet fitted.wav

# Step D: Full Bi-Level Neuro-Symbolic synthesis -> standalone editable .dsp
cp .env.example .env.local   # Add OPENROUTER_API_KEY, OPENAI_API_KEY, or DEEPSEEK_API_KEY
node bin/invdsp.mjs synth \
  --dry probe.wav --wet wet.wav \
  --preset astra_or --mode audio \
  --out recovered.dsp --render-wet recovered_wet.wav --report trace.json

# Works with ANY local OpenAI-compatible LLM (Ollama / vLLM / LM Studio) in audio-blind BL-Text mode!
node bin/invdsp.mjs synth \
  --dry probe.wav --wet wet.wav \
  --provider openai_compat --base-url http://127.0.0.1:11434/v1 \
  --model qwen2.5-coder:32b --mode text \
  --out recovered_local.dsp
```

### 3. Programmatic SDK & Scaffolding (`examples/`)

Import InvDSP directly as an ES module (`src/index.mjs`) or start from the 3 runnable examples in [`examples/`](examples/):

- [`examples/01_fit_existing_dsp.mjs`](examples/01_fit_existing_dsp.mjs) *(Zero API Keys)*: Fit a 5-slider Faust template against a black-box target using `optimizeFaustSliders(...)`.
- [`examples/02_synthesize_custom_audio.mjs`](examples/02_synthesize_custom_audio.mjs): Call `synthesizeEffect({dry, wet, modelCfg, ...})` programmatically on any dry/wet WAV pair.
- [`examples/03_custom_blackbox_task.mjs`](examples/03_custom_blackbox_task.mjs) *(Zero API Keys)*: Wrap your own non-Faust black-box processor and evaluate candidate `.dsp` programs on InvDSP's 4 disjoint unseen songs and 5 strictly unoptimized metrics.

```bash
node examples/01_fit_existing_dsp.mjs
node examples/03_custom_blackbox_task.mjs
```

### 4. Optional Native C++ `libfaust` LLVM-JIT Backend

Default execution uses `@grame/faustwasm` (`--backend wasm`, zero system setup). If you have `faust` + `cmake` installed (e.g., `brew install faust cmake`) and want **5–10x faster inner optimization** matching the paper's native LLVM-JIT runtime:

```bash
npm run build:native
INVDSP_BACKEND=native npm run verify
INVDSP_BACKEND=native node examples/01_fit_existing_dsp.mjs
```

See [`native/README.md`](native/README.md) for CMake details and architecture notes.

---

## Reproducing Paper Tables, Benchmarks & Figures

### Audit All Paper Numbers & Figures (Zero API Keys)

All audited raw run logs (`results/`) are included so every table, Wilcoxon signed-rank test, and vector figure in the paper can be independently reproduced with zero API spend:

```bash
# Reproduce Table 2, Table 3, per-task breakdowns, and task-level Wilcoxon tests
python3 scripts/analyze_results.py

# Regenerate Figures 1–4 into figures_out/ (requires matplotlib + numpy)
python3 scripts/generate_figures.py
```

### Run Benchmarks & Non-LLM Fixed-Rack Baselines

```bash
# Non-LLM 540-eval 23-parameter Fixed-Rack baselines (Coord+ES & CMA-ES, $0 API cost)
node scripts/run_fixed_rack.mjs --optimizer both --budget 540

# Non-LLM 540-eval 17-parameter Fixed Subtractive Synth baseline ($0 API cost)
npm run eval:fixed-synth

# InvAFx-12 LLM benchmark runner (supports built-in presets or --custom-model)
node scripts/run_invafx12.mjs --help
node scripts/run_invafx12.mjs --specs astra_or:bilevel_audio,deepseek:bilevel_text --budget 180

# InvSynth-4 zero-hint polyphonic synth benchmark runner
node scripts/run_invsynth4.mjs --help
```

---

## Key Results

### InvAFx-12 (12 True-Stereo Effects across 6 Families, 4 Disjoint Unseen Songs)

Across **228 audited runs** (4 LLM backbones + two 540-eval 23-parameter fixed racks), including two **external pure-JavaScript black boxes** (`afx_11`, `afx_12`) with zero Faust ground truth (metrics marked `*` are strictly unoptimized; lower is better):

| Method / Condition | Audio | Comp. | MR-STFT (dB) | LT-Spec | Log-Mel* | MFCC* | EnvRMS* | DR-Err* | LRCorr* | Params | Win CMA / Coord |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Dry Bypass (No FX) | -- | 12/12 | 6.38 | 5.18 | 5.84 | 26.79 | 5.10 | 3.24 | 0.217 | 0.0 | 0/12 / 0/12 |
| `Gemini-3.8` (`audio_only`) | Yes | 12/12 | 7.31 | 5.34 | 6.50 | 29.46 | 4.00 | 3.61 | 0.226 | 6.6 | 1/12 / 1/12 |
| `GPT-6.3-Astra` (`audio_only`, clean) | Yes | 12/12 | 4.43 | 2.99 | 3.89 | 18.31 | 2.39 | 2.06 | 0.141 | 6.5 | 4/12 / 1/12 |
| `GPT-6.3-Astra` (`probes_only`, clean) | No | 12/12 | 3.65 | 1.88 | 3.10 | 13.44 | 1.85 | 2.00 | 0.150 | 11.2 | 6/12 / 4/12 |
| `DeepSeek-Flash` (`BL-Text`, 3-seed) | No | 35/36 | 3.20 ± 0.31 | 1.45 | 2.63 ± 0.27 | 11.94 | 1.34 | 1.43 | 0.178 | 17.2 | 6/12 / 2/12 |
| `GPT-6.3-Astra` (`Bo3 NoFB`, 3-seed) | Yes | 36/36 | 2.63 ± 0.16 | **1.01** | 2.14 ± 0.14 | 10.07 | **0.97** | **1.01** | 0.117 | 14.4 | 9/12 / 9/12 |
| Fixed-Rack (`CMA-ES`, 540 evals, 0 LLM) | -- | 12/12 | 3.23 | 1.62 | 2.70 | 12.95 | 1.50 | 1.33 | 0.089 | 23.0 | -- |
| Fixed-Rack (`Coord+ES`, 540 evals, 0 LLM) | -- | 12/12 | 2.55 | 1.19 | 2.08 | 9.73 | 1.20 | 1.17 | **0.079** | 23.0 | -- |
| **`GPT-6.3-Astra` (`BL-Audio`, 3-seed)** | **Yes** | **36/36** | **2.48 ± 0.03** | 1.09 | **2.00 ± 0.03** | **9.25** | 0.99 | 1.11 | 0.103 | **15.1** | **11/12 / 10/12** |

- **Audio-blind text LLMs beat native-audio listening:** Wrapping audio-blind `DeepSeek-Flash` in `InvDSP` (`3.20 dB`) beats native-audio `GPT-6.3-Astra audio_only` (`4.43 dB`, $p = 0.0049$).
- **Beats both 540-eval fixed racks with leaner code:** `BL-Audio` beats CMA-ES on 11/12 tasks ($p = 0.027$) and Coord+ES on 10/12 tasks ($p = 0.042$), sweeping **10/10 non-oracle tasks** (`2.31 vs. 2.93 dB`) and both pure-JS black boxes (`2.66 vs. 3.26 dB`), with **93.6% active fitted controls** and live streaming **RTF = 0.047** (21x real-time at 48 kHz).

<p align="center">
  <img src="assets/fig2_invafx12_main.png" width="58%" alt="InvAFx-12 Per-Family Unoptimized Log-Mel Results"/>
</p>

### InvSynth-4 (Zero-Hint Cross-Modal Polyphonic Synthesizers)

Evaluated on an unseen 4-note dynamic melody plus unseen 3- and 4-voice polyphonic chords with zero architecture hints:

| Method | MR-STFT (dB) | LT-Spec | Log-Mel* | MFCC* | EnvRMS* | DR-Err* |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| PlainSine Baseline | 15.66 | 14.01 | 16.48 | 61.18 | 6.62 | 8.11 |
| `GPT-6.3-Astra` (`audio_only`) | 8.62 | 4.10 | 8.13 | 30.68 | 5.97 | 7.09 |
| Fixed Subtractive Synth (`CMA-ES`, 540) | 7.58 | 4.71 | 6.81 | 27.70 | 4.13 | 4.94 |
| Fixed Subtractive Synth (`Coord+ES`, 540) | 7.01 | 4.15 | 6.33 | 27.23 | 3.23 | 5.18 |
| `DeepSeek-Flash` (`BL-Text`, audio-blind) | 6.70 | 3.84 | 5.83 | 21.03 | 3.62 | 3.42 |
| **`GPT-6.3-Astra` (`BL-Audio`)** | **4.77** | **2.64** | **3.93** | **14.88** | **1.43** | **0.89** |

---

## Repository Structure

```text
InvDSP/
├── bin/
│   └── invdsp.mjs                 # CLI: export-probe | probe | fit | synth | verify
├── src/
│   ├── index.mjs                  # Public SDK barrel exports
│   ├── llm/
│   │   └── client.mjs             # Multi-provider LLM client (OpenRouter/OpenAI/DeepSeek/Ollama/vLLM)
│   ├── runtime/
│   │   ├── faust-sandbox.mjs      # Hybrid runtime: @grame/faustwasm (default) + optional Native LLVM-JIT
│   │   └── faust-api.mjs          # Local <1 ms stdfaust.lib API lookup (36 namespaces, 1,052 primitives)
│   ├── core/
│   │   ├── bilevel.mjs            # Core Bi-Level Neuro-Symbolic synthesis loop & CMA-ES wrapper
│   │   ├── probes.mjs             # Task-agnostic acoustic probes F_probe, MR-STFT, LT-Spec, L_Mod, residuals R_r
│   │   ├── optimizer.mjs          # Single-compile Pattern Search + Adaptive Sparse (1+1)-ES & Faust init patcher
│   │   ├── cmaes.mjs              # Full-covariance CMA-ES solver
│   │   └── metrics.mjs            # 5 strictly unoptimized metrics (Log-Mel*, MFCC*, EnvRMS*, DR-Err*, LRCorr*)
│   └── benchmarks/
│       ├── invafx12_tasks.mjs     # All 12 InvAFx-12 ground-truth effects (incl. pure-JS afx_11 & afx_12)
│       ├── stems_and_targets.mjs  # 2.8 s stereo probe loader & pure-JS black-box FX implementations
│       ├── invsynth4_tasks.mjs    # All 4 InvSynth-4 polyphonic synths & unseen melody/chord MIDI schedules
│       └── invsynth4_probes.mjs   # Cross-modal 3-note ADSR/harmonic probes & polyphonic inner optimizer
├── native/
│   ├── invdsp_jit.cpp             # Optional standalone C++17 libfaust LLVM-JIT headless stereo FX worker
│   ├── CMakeLists.txt             # Cross-platform CMake build
│   └── README.md                  # Build & benchmark guide
├── examples/
│   ├── 01_fit_existing_dsp.mjs    # Zero-API-key inner optimizer example
│   ├── 02_synthesize_custom_audio.mjs  # Programmatic SDK synthesis on user WAV pairs
│   └── 03_custom_blackbox_task.mjs     # Register & benchmark your own non-Faust black-box processor
├── scripts/
│   ├── verify_setup.mjs           # Zero-API-key end-to-end verification suite
│   ├── run_invafx12.mjs           # Multi-provider InvAFx-12 runner
│   ├── run_fixed_rack.mjs         # 540-eval 23-parameter Fixed-Rack Coord+ES & CMA-ES baselines
│   ├── run_invsynth4.mjs          # Zero-hint InvSynth-4 runner
│   ├── run_ubersynth_baseline.mjs # 540-eval 17-parameter Fixed Subtractive Synth baseline
│   ├── analyze_results.py         # Full paper audit & task-level Wilcoxon signed-rank test reproduction
│   └── generate_figures.py        # Reproduces paper Figures 1–4 from results/
├── data/
│   ├── faust_api_index.json       # Pre-indexed 1,052 stdfaust.lib primitives
│   └── stems/                     # 2.8 s stereo probe + 4 disjoint unseen stereo test songs (48 kHz)
├── outputs/
│   ├── invafx12/                  # Standalone synthesized .dsp programs (Astra BL-Audio & DeepSeek BL-Text)
│   └── invsynth4/                 # Standalone polyphonic synth .dsp programs (syn_01..syn_04)
└── results/                       # Complete audited JSON/JSONL logs backing every table & figure
```

---

## Citation

If you find **InvDSP**, **InvAFx-12**, or **InvSynth-4** useful in your research, please cite:

```bibtex
@article{ma2026invdsp,
  title         = {From Audio to Editable Code: Bi-Level Neuro-Symbolic Synthesis of Audio DSP Programs},
  author        = {Ma, Zhengyang},
  journal       = {arXiv preprint arXiv:2612.38842},
  year          = {2026},
  eprint        = {2612.38842},
  archivePrefix = {arXiv},
  primaryClass  = {cs.SD},
  url           = {https://arxiv.org/abs/2612.38842}
}
```

## License

Released under the [MIT License](LICENSE).

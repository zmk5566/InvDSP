# Optional Native C++ `libfaust` LLVM-JIT Accelerator

By default, **InvDSP** runs on the zero-install `@grame/faustwasm` WebAssembly sandbox (`--backend wasm`), which requires no C++ compiler or system Faust installation and executes bit-exact Faust DSP graphs on macOS, Linux, and Windows.

For large-scale benchmarks (e.g., 540-eval fixed-rack runs or multi-seed sweeps), you can optionally compile this standalone ~240-line C++17 LLVM-JIT worker (`invdsp_jit`) against `libfaust` for **5–10x faster inner-loop rendering** with zero recompilation across parameter trials.

## Build (macOS / Linux)

```bash
# 1. Install Faust with LLVM backend (macOS Homebrew example)
brew install faust cmake

# 2. Configure and build native/build/invdsp_jit
cd native
cmake -B build
cmake --build build --config Release
```

If `libfaust` is installed in a non-standard prefix, pass `-DFAUST_ROOT=/path/to/faust`.

## Usage

Once `native/build/invdsp_jit` exists, enable it via CLI flag or environment variable:

```bash
# Via CLI flag
npx invdsp fit --backend native --dsp template.dsp --dry dry.wav --wet wet.wav --out fitted.dsp

# Via environment variable (applies to all npm scripts & SDK calls)
INVDSP_BACKEND=native npm run verify
INVDSP_BACKEND=native npm run eval:fixed-rack
```

> Note: Stereo audio effects run in the native LLVM-JIT worker; polyphonic MIDI synthesizers (`InvSynth-4`) automatically route to the WebAssembly polyphonic runtime so all benchmarks remain seamlessly compatible.

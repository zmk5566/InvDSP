// Standalone pure-Node.js Faust WebAssembly offline sandbox (`@grame/faustwasm`).
// Implements the 4-op single-compile runtime protocol (`load`, `setParam`, `play`, `render`)
// for both stereo effects (2-in/2-out) and polyphonic MIDI synthesizers (0-in/2-out, 12 voices),
// plus WAV I/O, FFT spectral analysis, and acoustic safety probes.
import {existsSync, readFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {createRequire} from 'node:module';
import {dirname, resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {findFaustLibraryDir} from './faust-api.mjs';
import {
  instantiateFaustModuleFromFile,
  LibFaust,
  FaustCompiler,
  FaustMonoDspGenerator,
  FaustPolyDspGenerator,
} from '@grame/faustwasm/dist/esm/index.js';

export const SAMPLE_RATE = 48000;
const BLOCK_SIZE = 128;
const POLY_VOICES = 12;
const PROBE_FRAMES = Math.round(SAMPLE_RATE * 0.8);
const ACTIVE_END = Math.round(SAMPLE_RATE * 0.32);
const TAIL_START = Math.round(SAMPLE_RATE * 0.36);
const MAX_CODE_BYTES = 60000;
const EPS = 1e-12;

const STEMS_DIR = resolve(import.meta.dirname, '../../data/stems');

let compilerPromise = null;

async function getFaustCompiler() {
  if (!compilerPromise) {
    compilerPromise = (async () => {
      const require = createRequire(import.meta.url);
      const pkgPath = require.resolve('@grame/faustwasm/package.json');
      const wasmDir = resolve(dirname(pkgPath), 'libfaust-wasm');
      const faustModule = await instantiateFaustModuleFromFile(
        resolve(wasmDir, 'libfaust-wasm.js'),
        resolve(wasmDir, 'libfaust-wasm.data'),
        resolve(wasmDir, 'libfaust-wasm.wasm'),
      );
      const libFaust = new LibFaust(faustModule);
      return new FaustCompiler(libFaust);
    })();
  }
  return compilerPromise;
}

// Deterministic broadband + multi-harmonic centered stereo probe for quick acoustic verification.
function buildSyntheticFxProbe() {
  const left = new Float32Array(PROBE_FRAMES);
  const right = new Float32Array(PROBE_FRAMES);
  let seed = 0x12345678;
  const rand = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  const freqs = [110, 220, 330, 440, 880, 1760, 3520, 7040];
  const amps = [0.16, 0.18, 0.12, 0.16, 0.14, 0.12, 0.10, 0.08];
  const impulseAt = Math.round(SAMPLE_RATE * 0.01);
  const impulseLen = Math.round(SAMPLE_RATE * 0.008);
  const hotTransientAt = Math.round(SAMPLE_RATE * 0.032);
  const hotTransientLen = Math.round(SAMPLE_RATE * 0.014);
  const toneStart = Math.round(SAMPLE_RATE * 0.05);
  const toneEnd = Math.round(SAMPLE_RATE * 0.285);
  const fade = Math.round(SAMPLE_RATE * 0.012);

  for (let i = 0; i < PROBE_FRAMES; i++) {
    let x = 0;
    if (i >= impulseAt && i < impulseAt + impulseLen) {
      const env = Math.exp(-((i - impulseAt) / (impulseLen * 0.28)));
      x += 0.42 * env * rand();
    }
    if (i >= hotTransientAt && i < hotTransientAt + hotTransientLen) {
      const u = (i - hotTransientAt) / hotTransientLen;
      const env = Math.min(1, u / 0.06) * Math.exp(-u * 2.2);
      const t = (i - hotTransientAt) / SAMPLE_RATE;
      x += 0.92 * env * Math.sin(2 * Math.PI * 330 * t + Math.PI / 4);
    }
    if (i >= toneStart && i < toneEnd) {
      let env = 1;
      if (i - toneStart < fade) env = 0.5 - 0.5 * Math.cos((Math.PI * (i - toneStart)) / fade);
      else if (toneEnd - i < fade) env = 0.5 - 0.5 * Math.cos((Math.PI * (toneEnd - i)) / fade);
      const t = i / SAMPLE_RATE;
      let sum = 0;
      for (let k = 0; k < freqs.length; k++) sum += amps[k] * Math.sin(2 * Math.PI * freqs[k] * t);
      x += 0.48 * env * sum;
    }
    left[i] = Math.max(-0.85, Math.min(0.85, x));
    right[i] = left[i];
  }
  return {left, right};
}

export function floatStereoToAudioAsset(left, right, sampleRate = SAMPLE_RATE) {
  const frames = left.length;
  const pcm16 = new Int16Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    pcm16[i * 2] = Math.round(l * 32767);
    pcm16[i * 2 + 1] = Math.round(r * 32767);
  }
  return {
    sampleRate,
    channels: 2,
    frames,
    pcm: Buffer.from(pcm16.buffer).toString('base64'),
  };
}

function decodeAudioAsset(asset) {
  const raw = Buffer.from(asset.pcm, 'base64');
  const frames = asset.frames || Math.floor(raw.length / 4);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    left[i] = raw.readInt16LE(i * 4) / 32768;
    right[i] = raw.readInt16LE(i * 4 + 2) / 32768;
  }
  return {left, right, frames};
}

export function read16BitStereoWav(filenameOrPath) {
  const fullPath = existsSync(filenameOrPath) ? filenameOrPath : resolve(STEMS_DIR, filenameOrPath);
  const buf = readFileSync(fullPath);
  let offset = 12;
  let channels = 2;
  let sampleRate = SAMPLE_RATE;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const sz = buf.readUInt32LE(offset + 4);
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(offset + 10);
      sampleRate = buf.readUInt32LE(offset + 12);
      bitsPerSample = buf.readUInt16LE(offset + 22);
    } else if (id === 'data') {
      dataOffset = offset + 8;
      dataSize = sz;
      break;
    }
    offset += 8 + sz + (sz & 1);
  }
  if (dataOffset < 0 || bitsPerSample !== 16) {
    throw new Error(`Unsupported WAV format in ${fullPath} (expected 16-bit PCM).`);
  }
  const frameBytes = channels * 2;
  const frames = Math.floor(Math.min(dataSize, buf.length - dataOffset) / frameBytes);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const p = dataOffset + i * frameBytes;
    const l = buf.readInt16LE(p) / 32768;
    const r = channels >= 2 ? buf.readInt16LE(p + 2) / 32768 : l;
    left[i] = l;
    right[i] = r;
  }
  return {left, right, sampleRate, frames};
}

export function encodeStereoWav(left, right, sampleRate = SAMPLE_RATE) {
  const frames = left.length;
  const dataBytes = frames * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < frames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    buf.writeInt16LE(Math.round(l * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(r * 32767), 44 + i * 4 + 2);
  }
  return buf;
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1, curIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + half] * curRe - im[i + j + half] * curIm;
        const vIm = re[i + j + half] * curIm + im[i + j + half] * curRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

function spectralCentroidHz(left, right, start, end, sampleRate = SAMPLE_RATE) {
  const N = 2048;
  const hop = 1024;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  let weightedSum = 0;
  let totalPower = 0;
  for (let pos = start; pos + N <= end; pos += hop) {
    for (let i = 0; i < N; i++) {
      const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
      re[i] = 0.5 * (left[pos + i] + right[pos + i]) * win;
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k <= N / 2; k++) {
      const mag2 = re[k] * re[k] + im[k] * im[k];
      const freq = (k * sampleRate) / N;
      weightedSum += freq * mag2;
      totalPower += mag2;
    }
  }
  return totalPower > EPS ? weightedSum / totalPower : 0;
}

const toDb = x => (x > 1e-6 ? 20 * Math.log10(x) : -120);
const round2 = x => Math.round(x * 100) / 100;

export function analyzeStereoBuffer(left, right, {activeEnd = ACTIVE_END, tailStart = TAIL_START, sampleRate = SAMPLE_RATE} = {}) {
  const n = Math.min(left.length, right.length);
  let finite = true;
  let peak = 0;
  let fullSq = 0;
  let activeSq = 0;
  let activeCount = 0;
  let tailSq = 0;
  let tailCount = 0;
  let diffSq = 0;
  let sumSq = 0;
  let clippedSamples = 0;

  for (let i = 0; i < n; i++) {
    const l = left[i], r = right[i];
    if (!Number.isFinite(l) || !Number.isFinite(r)) {
      finite = false;
      continue;
    }
    const al = Math.abs(l), ar = Math.abs(r);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
    if (al >= 0.999) clippedSamples++;
    if (ar >= 0.999) clippedSamples++;
    const e = 0.5 * (l * l + r * r);
    fullSq += e;
    if (i < activeEnd) {
      activeSq += e;
      activeCount++;
    }
    if (i >= tailStart) {
      tailSq += e;
      tailCount++;
    }
    const d = l - r, s = l + r;
    diffSq += d * d;
    sumSq += s * s;
  }

  const rms = Math.sqrt(fullSq / Math.max(1, n));
  const activeRms = Math.sqrt(activeSq / Math.max(1, activeCount));
  const tailRms = Math.sqrt(tailSq / Math.max(1, tailCount));
  const rmsDbFS = toDb(rms);
  const activeRmsDbFS = toDb(activeRms);
  const tailRmsDbFS = toDb(tailRms);
  const peakDbFS = toDb(peak);
  const crestFactorDb = peakDbFS - activeRmsDbFS;
  const tailEnergyRatioDb = tailRmsDbFS - activeRmsDbFS;
  const stereoDiffRatio = sumSq > EPS ? Math.sqrt(diffSq / sumSq) : 0;
  const clippedFraction = clippedSamples / Math.max(1, 2 * n);
  const centroidHz = finite ? spectralCentroidHz(left, right, 0, Math.min(n, activeEnd), sampleRate) : 0;

  return {
    finite,
    peak: round2(peak),
    peakDbFS: round2(peakDbFS),
    rmsDbFS: round2(rmsDbFS),
    activeRmsDbFS: round2(activeRmsDbFS),
    tailRmsDbFS: round2(tailRmsDbFS),
    crestFactorDb: round2(crestFactorDb),
    tailEnergyRatioDb: round2(tailEnergyRatioDb),
    stereoDiffRatio: round2(stereoDiffRatio),
    clippedFraction: round2(clippedFraction),
    spectralCentroidHz: round2(centroidHz),
  };
}

const SYNTHETIC_FX_PROBE = buildSyntheticFxProbe();
const SYNTHETIC_FX_ASSET = floatStereoToAudioAsset(SYNTHETIC_FX_PROBE.left, SYNTHETIC_FX_PROBE.right, SAMPLE_RATE);
const DRY_FX_STATS = analyzeStereoBuffer(SYNTHETIC_FX_PROBE.left, SYNTHETIC_FX_PROBE.right);

function extractDescriptors(processor, device) {
  const descs = processor.getDescriptors?.() ?? [];
  return descs
    .filter(d => d && d.address && ['hslider', 'vslider', 'nentry', 'button', 'checkbox'].includes(d.type))
    .map(d => ({
      device,
      label: d.label || d.shortname || d.address.split('/').pop(),
      address: d.address,
      min: Number.isFinite(d.min) ? d.min : 0,
      max: Number.isFinite(d.max) ? d.max : 1,
      init: Number.isFinite(d.init) ? d.init : 0,
      step: Number.isFinite(d.step) ? d.step : 0.01,
    }));
}

// Single-compile Faust WASM offline engine supporting the exact 4-op protocol.
class FaustWasmEngine {
  constructor() {
    this.mode = null; // 'effect' | 'instrument'
    this.processor = null;
    this.assets = new Map();
    this.paramValues = new Map();
    this.activeClip = null;
    this.midiQueue = [];
    this.midiCursor = 0;
    this.sampleCursor = 0;
  }

  destroyProcessor() {
    if (this.processor) {
      try { this.processor.destroy?.(); } catch {}
      this.processor = null;
    }
  }

  async request(req) {
    if (req.op === 'load') {
      this.destroyProcessor();
      this.assets.clear();
      this.paramValues.clear();
      if (req.audioAssets) {
        for (const [id, asset] of Object.entries(req.audioAssets)) {
          this.assets.set(id, decodeAudioAsset(asset));
        }
      }
      const rack = req.racks?.[0];
      if (!rack) throw new Error('Expected racks[0] in load request.');
      const compiler = await getFaustCompiler();

      if (rack.effects && rack.effects.length > 0) {
        const fx = rack.effects[0];
        const gen = new FaustMonoDspGenerator();
        await gen.compile(compiler, 'Effect', fx.code, '-ftz 2');
        const proc = await gen.createOfflineProcessor(SAMPLE_RATE, BLOCK_SIZE);
        if (!proc) throw new Error('Faust effect compilation returned null processor.');
        const nIn = proc.getNumInputs();
        const nOut = proc.getNumOutputs();
        if (nIn !== 2 || nOut !== 2) {
          proc.destroy?.();
          throw new Error(`Effect needs stereo input and output (got ${nIn} in, ${nOut} out).`);
        }
        this.mode = 'effect';
        this.processor = proc;
        const params = extractDescriptors(proc, fx.id || 'effect');
        for (const p of params) this.paramValues.set(p.address, p.init);
        return {ok: true, parameters: [params]};
      }

      if (rack.instrument) {
        const gen = new FaustPolyDspGenerator();
        const polyCode = /\beffect\s*=/.test(rack.instrument)
          ? rack.instrument
          : `${rack.instrument}\neffect = _, _;\n`;
        await gen.compile(compiler, 'Instrument', polyCode, '-ftz 2');
        const proc = await gen.createOfflineProcessor(SAMPLE_RATE, BLOCK_SIZE, POLY_VOICES);
        if (!proc) throw new Error('Faust instrument compilation returned null processor.');
        const nOut = proc.getNumOutputs();
        if (nOut < 1 || nOut > 2) {
          proc.destroy?.();
          throw new Error(`Instrument needs mono or stereo output (got ${nOut} outputs).`);
        }
        this.mode = 'instrument';
        this.processor = proc;
        const params = extractDescriptors(proc, 'instrument');
        for (const p of params) this.paramValues.set(p.address, p.init);
        return {ok: true, parameters: [params]};
      }

      throw new Error('Rack must specify either effects[0] or instrument.');
    }

    if (req.op === 'setParam') {
      if (!this.processor) throw new Error('No DSP loaded.');
      this.paramValues.set(req.address, req.value);
      this.processor.setParamValue(req.address, req.value);
      return {ok: true};
    }

    if (req.op === 'play') {
      if (!this.processor) throw new Error('No DSP loaded.');
      // Reset internal delay lines / filter states without recompiling!
      this.processor.instanceClear();
      if (this.mode === 'instrument') {
        this.processor.allNotesOff?.(true);
      }
      this.processor.start();
      // Re-apply latest slider values
      for (const [addr, val] of this.paramValues.entries()) {
        this.processor.setParamValue(addr, val);
      }
      const midi = [];
      for (const ev of req.events ?? []) {
        if (ev.address !== undefined && ev.value !== undefined) {
          this.paramValues.set(ev.address, ev.value);
          this.processor.setParamValue(ev.address, ev.value);
        } else if (ev.status !== undefined) {
          midi.push({
            sample: Math.max(0, Math.round((ev.time || 0) * SAMPLE_RATE)),
            status: ev.status,
            data1: ev.data1 ?? 60,
            data2: ev.data2 ?? 0,
          });
        }
      }
      midi.sort((a, b) => a.sample - b.sample);
      this.midiQueue = midi;
      this.midiCursor = 0;
      this.sampleCursor = Math.max(0, Math.round((req.position || 0) * SAMPLE_RATE));

      const clip = req.audioClips?.[0];
      if (clip && this.assets.has(clip.assetId)) {
        const asset = this.assets.get(clip.assetId);
        this.activeClip = {
          left: asset.left,
          right: asset.right,
          startSample: Math.round((clip.time || 0) * SAMPLE_RATE),
          offsetSample: Math.round((clip.offset || 0) * SAMPLE_RATE),
          endSample: Math.round(((clip.time || 0) + (clip.duration || asset.frames / SAMPLE_RATE)) * SAMPLE_RATE),
        };
      } else {
        this.activeClip = null;
      }
      return {ok: true};
    }

    if (req.op === 'render') {
      if (!this.processor) throw new Error('No DSP loaded.');
      const total = req.frames | 0;
      const outL = new Float32Array(total);
      const outR = new Float32Array(total);
      const nOut = this.processor.getNumOutputs();
      const inL = new Float32Array(BLOCK_SIZE);
      const inR = new Float32Array(BLOCK_SIZE);
      const blockOut = Array.from({length: nOut}, () => new Float32Array(BLOCK_SIZE));

      let written = 0;
      while (written < total) {
        const n = Math.min(BLOCK_SIZE, total - written);
        const curSample = this.sampleCursor;

        // Dispatch MIDI events scheduled up to this block boundary
        while (this.midiCursor < this.midiQueue.length && this.midiQueue[this.midiCursor].sample <= curSample) {
          const ev = this.midiQueue[this.midiCursor++];
          const type = ev.status & 0xf0;
          const ch = ev.status & 0x0f;
          if (this.mode === 'instrument') {
            if (type === 0x90 && ev.data2 > 0) this.processor.keyOn(ch, ev.data1, ev.data2);
            else if (type === 0x80 || (type === 0x90 && ev.data2 === 0)) this.processor.keyOff(ch, ev.data1, ev.data2);
          }
        }

        if (this.mode === 'effect') {
          inL.fill(0);
          inR.fill(0);
          if (this.activeClip) {
            const {left: srcL, right: srcR, startSample, offsetSample, endSample} = this.activeClip;
            for (let i = 0; i < n; i++) {
              const t = curSample + i;
              if (t >= startSample && t < endSample) {
                const idx = offsetSample + (t - startSample);
                if (idx >= 0 && idx < srcL.length) {
                  inL[i] = srcL[idx];
                  inR[i] = srcR[idx];
                }
              }
            }
          }
          this.processor.compute([inL, inR], blockOut);
        } else {
          this.processor.compute([], blockOut);
        }

        const ch0 = blockOut[0];
        const ch1 = nOut >= 2 ? blockOut[1] : blockOut[0];
        for (let i = 0; i < n; i++) {
          outL[written + i] = ch0[i];
          outR[written + i] = ch1[i];
        }
        written += n;
        this.sampleCursor += n;
      }
      return {left: outL, right: outR};
    }

    throw new Error(`Unknown sandbox op: ${req.op}`);
  }
}

class NativeFaustWorker {
  constructor(binaryPath) {
    this.binaryPath = binaryPath;
    this.proc = null;
    this.rl = null;
    this.pending = [];
    this.assets = new Map();
  }

  ensureProc() {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) return;
    const args = ['--sample-rate', String(SAMPLE_RATE)];
    const libDir = findFaustLibraryDir();
    if (libDir) args.push('--faust-lib', libDir);
    this.proc = spawn(this.binaryPath, args, {stdio: ['pipe', 'pipe', 'pipe']});
    this.rl = createInterface({input: this.proc.stdout, crlfDelay: Infinity});
    this.rl.on('line', line => {
      const waiter = this.pending.shift();
      if (!waiter) return;
      try {
        const msg = JSON.parse(line);
        if (msg.ok === false) waiter.reject(new Error(msg.error || 'Native JIT error'));
        else waiter.resolve(msg);
      } catch (err) {
        waiter.reject(new Error(`Invalid native worker JSON: ${line.slice(0, 120)}`));
      }
    });
    this.proc.on('exit', code => {
      while (this.pending.length) {
        this.pending.shift().reject(new Error(`Native JIT worker exited unexpectedly (code=${code}).`));
      }
      this.proc = null;
    });
  }

  sendLine(line) {
    this.ensureProc();
    return new Promise((resolveFn, rejectFn) => {
      this.pending.push({resolve: resolveFn, reject: rejectFn});
      this.proc.stdin.write(line + '\n');
    });
  }

  async request(req) {
    if (req.op === 'load') {
      this.assets.clear();
      let pcmB64 = '-';
      if (req.audioAssets) {
        for (const [id, asset] of Object.entries(req.audioAssets)) {
          this.assets.set(id, asset);
          pcmB64 = asset.pcm || '-';
        }
      }
      const fx = req.racks?.[0]?.effects?.[0];
      if (!fx) throw new Error('NativeFaustWorker only handles stereo effects.');
      const codeB64 = Buffer.from(fx.code, 'utf8').toString('base64');
      const res = await this.sendLine(`LOAD_FX ${codeB64} ${pcmB64}`);
      return {ok: true, parameters: [res.parameters || []]};
    }

    if (req.op === 'setParam') {
      const addrB64 = Buffer.from(String(req.address), 'utf8').toString('base64');
      await this.sendLine(`SET_PARAM ${addrB64} ${Number(req.value)}`);
      return {ok: true};
    }

    if (req.op === 'play') {
      for (const ev of req.events ?? []) {
        if (ev.address !== undefined && ev.value !== undefined) {
          const addrB64 = Buffer.from(String(ev.address), 'utf8').toString('base64');
          await this.sendLine(`SET_PARAM ${addrB64} ${Number(ev.value)}`);
        }
      }
      const clip = req.audioClips?.[0];
      const startSample = Math.round((clip?.time || 0) * SAMPLE_RATE);
      const asset = clip ? this.assets.get(clip.assetId) : null;
      const durSamples = Math.round((clip?.duration || (asset ? asset.frames / SAMPLE_RATE : 0)) * SAMPLE_RATE);
      await this.sendLine(`PLAY_FX ${startSample} ${durSamples}`);
      return {ok: true};
    }

    if (req.op === 'render') {
      const total = req.frames | 0;
      const res = await this.sendLine(`RENDER ${total}`);
      const raw = Buffer.from(res.pcm_f32_b64 || '', 'base64');
      const floats = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
      const left = new Float32Array(total);
      const right = new Float32Array(total);
      for (let i = 0; i < total; i++) {
        left[i] = floats[i * 2] ?? 0;
        right[i] = floats[i * 2 + 1] ?? 0;
      }
      return {left, right};
    }

    throw new Error(`Unknown sandbox op: ${req.op}`);
  }

  destroy() {
    if (this.proc) {
      try { this.proc.stdin.write('QUIT\n'); } catch {}
      try { this.proc.kill(); } catch {}
      this.proc = null;
    }
    this.rl?.close();
    this.rl = null;
  }
}

export function resolveNativeBinary() {
  const candidates = [
    process.env.INVDSP_NATIVE_BIN,
    resolve(import.meta.dirname, '../../native/build/invdsp_jit'),
    resolve(import.meta.dirname, '../../native/build/Release/invdsp_jit'),
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

let requestedBackend = (process.env.INVDSP_BACKEND || 'wasm').toLowerCase();

export function setSandboxBackend(mode) {
  const m = String(mode || 'wasm').toLowerCase();
  if (m !== 'wasm' && m !== 'native') {
    throw new Error(`Invalid backend "${mode}". Expected "wasm" or "native".`);
  }
  if (m === 'native' && !resolveNativeBinary()) {
    throw new Error(
      'Native LLVM-JIT backend requested, but native/build/invdsp_jit was not found. ' +
      'Build it via `npm run build:native` (see native/README.md) or use `--backend wasm`.'
    );
  }
  requestedBackend = m;
}

export function getSandboxBackendInfo() {
  const nativeBin = resolveNativeBinary();
  const active = requestedBackend === 'native' && nativeBin ? 'native' : 'wasm';
  return {
    backend: active,
    nativeAvailable: Boolean(nativeBin),
    nativeBinary: nativeBin,
  };
}

// Hybrid router: routes stereo FX to Native LLVM-JIT when enabled, and polyphonic
// MIDI instruments cleanly to FaustWasmEngine.
class HybridSandboxEngine {
  constructor() {
    this.wasm = new FaustWasmEngine();
    this.native = null;
    this.activeTarget = this.wasm;
  }

  async request(req) {
    if (req.op === 'load') {
      const isFx = Boolean(req.racks?.[0]?.effects?.length);
      const nativeBin = requestedBackend === 'native' ? resolveNativeBinary() : null;
      if (isFx && nativeBin) {
        if (!this.native) this.native = new NativeFaustWorker(nativeBin);
        this.activeTarget = this.native;
      } else {
        this.activeTarget = this.wasm;
      }
    }
    return this.activeTarget.request(req);
  }

  destroyProcessor() {
    this.wasm.destroyProcessor();
    this.native?.destroy();
    this.native = null;
  }
}

class HeadlessSandboxPool {
  constructor() {
    this.engine = null;
    this.queue = Promise.resolve();
  }
  ensure() {
    if (!this.engine) this.engine = new HybridSandboxEngine();
    return this.engine;
  }
  async reset() {
    if (this.engine) {
      this.engine.destroyProcessor();
      this.engine = null;
    }
  }
  run(fn, signal) {
    const task = this.queue.then(async () => {
      signal?.throwIfAborted();
      const engine = this.ensure();
      return await fn(engine);
    });
    this.queue = task.catch(() => {});
    return task;
  }
}

export const sandboxPool = new HeadlessSandboxPool();

async function renderFrames(engine, totalFrames) {
  const left = new Float32Array(totalFrames);
  const right = new Float32Array(totalFrames);
  for (let offset = 0; offset < totalFrames; offset += 8192) {
    const chunk = Math.min(8192, totalFrames - offset);
    const out = await engine.request({op: 'render', frames: chunk});
    for (let i = 0; i < chunk; i++) {
      left[offset + i] = out.left[i];
      right[offset + i] = out.right[i];
    }
  }
  return {left, right};
}

function checkAcousticSafety(stats) {
  if (!stats.finite) {
    return {ok: false, reason: 'non_finite', message: 'DSP produced NaN or infinite samples during sandbox probe.'};
  }
  if (stats.rmsDbFS < -60) {
    return {ok: false, reason: 'silent', message: `DSP output is effectively silent (${stats.rmsDbFS} dBFS RMS).`};
  }
  if (stats.peak > 1.25 || stats.clippedFraction > 0.25) {
    return {ok: false, reason: 'clipping', message: `DSP output severely clipped or diverged (peak=${stats.peak}, ${stats.peakDbFS} dBFS).`};
  }
  return {ok: true};
}

async function compileAndProbe(engine, code, mode, {acousticProbe = true, returnWav = false} = {}) {
  const t0 = performance.now();
  let loadRes;
  if (mode === 'effect') {
    loadRes = await engine.request({
      op: 'load',
      audioAssets: {probe: SYNTHETIC_FX_ASSET},
      racks: [{audioTrack: true, gain: 1, pan: 0, effects: [{id: 'effect', code}]}],
    });
  } else {
    loadRes = await engine.request({
      op: 'load',
      racks: [{instrument: code, effects: [], gain: 1, pan: 0}],
    });
  }
  const compileMs = Math.round(performance.now() - t0);
  const parameters = (loadRes.parameters?.[0] ?? []).map(p => ({
    label: p.label, address: p.address, min: p.min, max: p.max, init: p.init,
  }));

  if (!acousticProbe) {
    return {ok: true, mode, compileMs, probeMs: 0, parameters, telemetry: null};
  }

  const t1 = performance.now();
  if (mode === 'effect') {
    await engine.request({
      op: 'play',
      events: [],
      audioClips: [{assetId: 'probe', track: 0, time: 0, duration: PROBE_FRAMES / SAMPLE_RATE, offset: 0}],
      position: 0,
      end: PROBE_FRAMES / SAMPLE_RATE,
    });
  } else {
    await engine.request({
      op: 'play',
      events: [
        {time: 0.02, track: 0, status: 0x90, data1: 60, data2: 100},
        {time: 0.32, track: 0, status: 0x80, data1: 60, data2: 0},
      ],
      position: 0,
      end: PROBE_FRAMES / SAMPLE_RATE,
    });
  }
  const {left, right} = await renderFrames(engine, PROBE_FRAMES);
  const probeMs = Math.round(performance.now() - t1);
  const stats = analyzeStereoBuffer(left, right);
  const safety = checkAcousticSafety(stats);

  const telemetry = mode === 'effect'
    ? {
        rmsDbFS: stats.rmsDbFS,
        activeRmsDbFS: stats.activeRmsDbFS,
        deltaRmsDb: round2(stats.activeRmsDbFS - DRY_FX_STATS.activeRmsDbFS),
        peakDbFS: stats.peakDbFS,
        crestFactorDb: stats.crestFactorDb,
        deltaCrestFactorDb: round2(stats.crestFactorDb - DRY_FX_STATS.crestFactorDb),
        spectralCentroidHz: stats.spectralCentroidHz,
        deltaSpectralCentroidHz: round2(stats.spectralCentroidHz - DRY_FX_STATS.spectralCentroidHz),
        tailEnergyRatioDb: stats.tailEnergyRatioDb,
        stereoDiffRatio: stats.stereoDiffRatio,
      }
    : {
        rmsDbFS: stats.rmsDbFS,
        activeRmsDbFS: stats.activeRmsDbFS,
        peakDbFS: stats.peakDbFS,
        crestFactorDb: stats.crestFactorDb,
        spectralCentroidHz: stats.spectralCentroidHz,
        tailEnergyRatioDb: stats.tailEnergyRatioDb,
        stereoDiffRatio: stats.stereoDiffRatio,
      };

  const result = {
    ok: safety.ok,
    stage: safety.ok ? 'verified' : 'acoustic',
    reason: safety.reason ?? null,
    error: safety.ok ? null : safety.message,
    mode,
    compileMs,
    probeMs,
    parameters,
    telemetry,
  };
  if (returnWav) {
    result.wetWav = encodeStereoWav(left, right, SAMPLE_RATE);
    if (mode === 'effect') result.dryWav = encodeStereoWav(SYNTHETIC_FX_PROBE.left, SYNTHETIC_FX_PROBE.right, SAMPLE_RATE);
  }
  return result;
}

export async function verifyDspDraft(code, {mode = 'effect', acousticProbe = true, returnWav = false, throwOnFail = true, signal} = {}) {
  if (typeof code !== 'string' || !code.trim() || Buffer.byteLength(code) > MAX_CODE_BYTES) {
    const err = Object.assign(Error('Expected a complete Faust DSP program of at most 60000 bytes.'), {stage: 'input', reason: 'invalid_source'});
    if (throwOnFail) throw err;
    return {ok: false, stage: 'input', reason: 'invalid_source', error: err.message};
  }
  const out = await sandboxPool.run(async engine => {
    try {
      const targetMode = mode === 'auto' ? 'effect' : mode;
      return await compileAndProbe(engine, code, targetMode, {acousticProbe, returnWav});
    } catch (firstErr) {
      if (mode === 'auto' && /Effect needs stereo input and output/i.test(String(firstErr.message))) {
        try {
          return await compileAndProbe(engine, code, 'instrument', {acousticProbe, returnWav});
        } catch (instErr) {
          return {ok: false, stage: 'compile', reason: 'compile_error', error: String(instErr.message || instErr)};
        }
      }
      return {ok: false, stage: 'compile', reason: 'compile_error', error: String(firstErr.message || firstErr)};
    }
  }, signal);

  if (!out.ok && throwOnFail) {
    const detail = out.telemetry ? `${out.error} Telemetry: ${JSON.stringify(out.telemetry)}` : out.error;
    throw Object.assign(Error(detail), {stage: out.stage, reason: out.reason, telemetry: out.telemetry});
  }
  return out;
}

export async function renderCandidateOnStem({code, mode = 'effect', left, right, midiEvents, durationSec, sampleRate = SAMPLE_RATE, signal}) {
  return sandboxPool.run(async engine => {
    const totalFrames = Math.round((durationSec ?? (left ? left.length / sampleRate : 2.0)) * sampleRate);
    if (mode === 'effect') {
      const asset = floatStereoToAudioAsset(left, right, sampleRate);
      await engine.request({
        op: 'load',
        audioAssets: {stem: asset},
        racks: [{audioTrack: true, gain: 1, pan: 0, effects: [{id: 'effect', code}]}],
      });
      await engine.request({
        op: 'play',
        events: [],
        audioClips: [{assetId: 'stem', track: 0, time: 0, duration: left.length / sampleRate, offset: 0}],
        position: 0,
        end: totalFrames / sampleRate,
      });
    } else {
      await engine.request({
        op: 'load',
        racks: [{instrument: code, effects: [], gain: 1, pan: 0}],
      });
      await engine.request({
        op: 'play',
        events: midiEvents ?? [
          {time: 0.05, track: 0, status: 0x90, data1: 60, data2: 100},
          {time: 0.55, track: 0, status: 0x80, data1: 60, data2: 0},
          {time: 0.80, track: 0, status: 0x90, data1: 67, data2: 100},
          {time: 1.30, track: 0, status: 0x80, data1: 67, data2: 0},
        ],
        position: 0,
        end: totalFrames / sampleRate,
      });
    }
    return renderFrames(engine, totalFrames);
  }, signal);
}

export async function shutdownSandbox() {
  await sandboxPool.reset();
}

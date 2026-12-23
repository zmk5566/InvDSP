// InvSynth-4: 4 Structurally Orthogonal Polyphonic Synthesizers for Open-Vocabulary
// MIDI-Audio-to-Faust-Code Inverse Synthesis (20% Generality Extension for ICME 2027).
// Fit on MIDI Sequence A; evaluate generalization on TWO completely unseen MIDI sequences
// (unseen melody + unseen polyphonic chords!).
import {
  renderCandidateOnStem,
  encodeStereoWav,
} from '../runtime/faust-sandbox.mjs';
import {SR} from '../core/probes.mjs';

// Fitting MIDI Sequence A (2.4 s): 3 single notes spanning bass, mid, bright registers
export const MIDI_FIT_A = {
  durationSec: 2.40,
  notes: [
    {name: 'C3', midi: 48, hz: 130.8128, vel: 110, on: 0.05, off: 0.60},
    {name: 'A4', midi: 69, hz: 440.0000, vel: 92,  on: 0.78, off: 1.42},
    {name: 'E5', midi: 76, hz: 659.2551, vel: 102, on: 1.58, off: 2.15},
  ],
  events: [
    {time: 0.05, track: 0, status: 0x90, data1: 48, data2: 110},
    {time: 0.60, track: 0, status: 0x80, data1: 48, data2: 0},
    {time: 0.78, track: 0, status: 0x90, data1: 69, data2: 92},
    {time: 1.42, track: 0, status: 0x80, data1: 69, data2: 0},
    {time: 1.58, track: 0, status: 0x90, data1: 76, data2: 102},
    {time: 2.15, track: 0, status: 0x80, data1: 76, data2: 0},
  ],
};

// Held-Out Unseen MIDI Sequence B1 (2.6 s): Completely different pitches, velocities & durations
export const MIDI_HELDOUT_MELODY = {
  name: 'heldout_melody',
  durationSec: 2.65,
  events: [
    {time: 0.05, track: 0, status: 0x90, data1: 53, data2: 86},  // F3
    {time: 0.45, track: 0, status: 0x80, data1: 53, data2: 0},
    {time: 0.56, track: 0, status: 0x90, data1: 62, data2: 116}, // D4
    {time: 1.06, track: 0, status: 0x80, data1: 62, data2: 0},
    {time: 1.18, track: 0, status: 0x90, data1: 70, data2: 76},  // Bb4
    {time: 1.76, track: 0, status: 0x80, data1: 70, data2: 0},
    {time: 1.88, track: 0, status: 0x90, data1: 79, data2: 108}, // G5
    {time: 2.40, track: 0, status: 0x80, data1: 79, data2: 0},
  ],
};

// Held-Out Unseen MIDI Sequence B2 (2.6 s): Polyphonic chords (3-voice + 4-voice!)
export const MIDI_HELDOUT_CHORDS = {
  name: 'heldout_chords',
  durationSec: 2.65,
  events: [
    // Dm triad (D3, A3, F4)
    {time: 0.05, track: 0, status: 0x90, data1: 50, data2: 95},
    {time: 0.07, track: 0, status: 0x90, data1: 57, data2: 88},
    {time: 0.09, track: 0, status: 0x90, data1: 65, data2: 92},
    {time: 1.02, track: 0, status: 0x80, data1: 50, data2: 0},
    {time: 1.02, track: 0, status: 0x80, data1: 57, data2: 0},
    {time: 1.02, track: 0, status: 0x80, data1: 65, data2: 0},
    // G7 chord (G3, B3, D4, F4)
    {time: 1.24, track: 0, status: 0x90, data1: 55, data2: 90},
    {time: 1.26, track: 0, status: 0x90, data1: 59, data2: 86},
    {time: 1.28, track: 0, status: 0x90, data1: 62, data2: 94},
    {time: 1.30, track: 0, status: 0x90, data1: 65, data2: 82},
    {time: 2.28, track: 0, status: 0x80, data1: 55, data2: 0},
    {time: 2.28, track: 0, status: 0x80, data1: 59, data2: 0},
    {time: 2.28, track: 0, status: 0x80, data1: 62, data2: 0},
    {time: 2.28, track: 0, status: 0x80, data1: 65, data2: 0},
  ],
};

// 4 Structurally Orthogonal Polyphonic Synthesizers (cannot be spanned by any fixed synth rack!)
export const INVSYNTH4_TASKS = [
  {
    id: 'syn_01_subtractive_acid',
    architecture: 'subtractive_filter_env',
    description: 'Sawtooth + ADSR resonant lowpass sweep (320 -> 3800 Hz, Q=3.0) + warm tanh drive',
    faustCode: `
import("stdfaust.lib");
declare name "Ref Synth 01 Acid Subtractive";
freq = hslider("freq", 440, 20, 20000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
ampEnv = en.adsr(0.006, 0.22, 0.42, 0.14, gate);
filtEnv = en.adsr(0.004, 0.16, 0.12, 0.12, gate);
cut = min(14000, 320.0 + 3600.0 * filtEnv);
sig = os.sawtooth(freq) : fi.resonlp(cut, 3.0, 1.0) : *(1.8) : ma.tanh : *(ampEnv * gain * 0.42);
process = sig, sig;
`,
  },
  {
    id: 'syn_02_fm_bell_ep',
    architecture: 'fm_synthesis',
    description: '2-operator FM electric-bell (mod ratio 2.0, decaying index 3.6 -> 0.35) + subtle stereo 9ms Haas width',
    faustCode: `
import("stdfaust.lib");
declare name "Ref Synth 02 FM Bell EP";
freq = hslider("freq", 440, 20, 20000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
ampEnv = en.adsr(0.003, 0.45, 0.22, 0.22, gate);
idxEnv = en.adsr(0.002, 0.18, 0.10, 0.15, gate);
modSig = os.osc(freq * 2.0) * (freq * (0.35 + 3.4 * idxEnv));
car = os.osc(max(20.0, freq + modSig)) * ampEnv * gain * 0.45;
process = car, (car : de.delay(2048, int(0.009 * ma.SR)));
`,
  },
  {
    id: 'syn_03_karplus_pluck',
    architecture: 'physical_modeling_waveguide',
    description: 'Deterministic-impulse Karplus-Strong plucked string waveguide (damped fractional delay loop)',
    // Uses a deterministic short filtered pulse-train burst (NOT random noise seed!) so acoustic equivalence is well-posed!
    faustCode: `
import("stdfaust.lib");
declare name "Ref Synth 03 Waveguide Pluck";
freq = hslider("freq", 440, 20, 20000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
period = ma.SR / max(30.0, freq);
delSamp = max(1.0, period - 1.5);
trig = gate > gate';
burstLen = int(max(12, min(400, period)));
burstEnv = (trig : ba.countdown(burstLen)) > 0;
// Deterministic broadband exciter (rich saw + impulse) so output is repeatable across runs
exciter = (os.sawtooth(freq * 2.71) + 0.5 * os.triangle(freq * 5.13)) * burstEnv * gain * 0.7 : fi.lowpass(1, 4500);
avgLP(x) = 0.5 * (x + x');
str = exciter : (+ ~ (de.fdelay4(4096, delSamp) : avgLP : *(0.9955)));
out = str : fi.dcblocker : *(en.asr(0.001, 1.0, 0.10, gate)) : *(0.55);
process = out, out;
`,
  },
  {
    id: 'syn_04_stereo_detune_pad',
    architecture: 'stereo_detuned_pad',
    description: 'Lush stereo detuned triple-sawtooth pad (+/-10 cents panned wide L/R) + slow ADSR (160ms att / 280ms rel) + warm LPF 1750 Hz',
    faustCode: `
import("stdfaust.lib");
declare name "Ref Synth 04 Stereo Detune Pad";
freq = hslider("freq", 440, 20, 20000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");
ampEnv = en.adsr(0.16, 0.25, 0.78, 0.28, gate);
sCenter = os.sawtooth(freq);
sDown = os.sawtooth(freq * 0.9942);
sUp = os.sawtooth(freq * 1.0058);
lRaw = (0.55 * sCenter + 0.75 * sDown + 0.20 * sUp) : fi.lowpass(2, 1750);
rRaw = (0.55 * sCenter + 0.20 * sDown + 0.75 * sUp) : fi.lowpass(2, 1750);
process = lRaw * ampEnv * gain * 0.30, rRaw * ampEnv * gain * 0.30;
`,
  },
];

const synthCache = new Map();
export async function renderSynthTaskAll(taskDef) {
  if (synthCache.has(taskDef.id)) return synthCache.get(taskDef.id);
  const fitWet = await renderCandidateOnStem({
    code: taskDef.faustCode, mode: 'instrument', midiEvents: MIDI_FIT_A.events, durationSec: MIDI_FIT_A.durationSec,
  });
  const melWet = await renderCandidateOnStem({
    code: taskDef.faustCode, mode: 'instrument', midiEvents: MIDI_HELDOUT_MELODY.events, durationSec: MIDI_HELDOUT_MELODY.durationSec,
  });
  const chdWet = await renderCandidateOnStem({
    code: taskDef.faustCode, mode: 'instrument', midiEvents: MIDI_HELDOUT_CHORDS.events, durationSec: MIDI_HELDOUT_CHORDS.durationSec,
  });
  const entry = {
    fitWet,
    fitWetWav: encodeStereoWav(fitWet.left, fitWet.right, SR),
    heldOut: [
      {name: MIDI_HELDOUT_MELODY.name, midi: MIDI_HELDOUT_MELODY, audio: melWet},
      {name: MIDI_HELDOUT_CHORDS.name, midi: MIDI_HELDOUT_CHORDS, audio: chdWet},
    ],
  };
  synthCache.set(taskDef.id, entry);
  return entry;
}

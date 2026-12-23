import("stdfaust.lib");
declare name "Synth";

// ---- MIDI voice controls ----
freq = hslider("freq", 440, 20, 20000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");

// ---- excitation: square/saw blend + additive odd-harmonic boost + inharmonic layer ----
sqMix     = hslider("Square Saw Mix", 0, 0, 1, 0.001);
oddBoost  = hslider("Odd Harm Boost", 0.64973, 0, 1.5, 0.001);
detuneMix = hslider("Detune Mix", 0.138, 0, 0.6, 0.001);
detuneCts = hslider("Detune Cents", 38, -40, 40, 0.01);

// ---- amplitude envelope (decay time shortened for higher notes) ----
attTime  = hslider("Attack Time", 0.000087672, 0.00005, 0.05, 0.00001);
decTime  = hslider("Decay Time", 0.64208, 0.01, 5.0, 0.001);
decSlope = hslider("Decay Freq Slope", 2.9, 0, 5.0, 0.01);
susLevel = hslider("Sustain Level", 0.06094, 0.001, 1.0, 0.001);
relTime  = hslider("Release Time", 0.085982, 0.005, 3.0, 0.001);

// ---- independent fast brightness envelope for evolving low-pass ----
cutBase = hslider("Cutoff Base", 2265.2, 80, 8000, 1);
cutKey  = hslider("Cutoff KeyTrack", 0, 0, 1.5, 0.001);
cutEnv  = hslider("Cutoff Env Amount", 1.32, 0, 8.0, 0.001);
fDecay  = hslider("Filter Decay", 0.10478, 0.01, 2.0, 0.001);

// ---- stereo (target is dual-mono: width initialized to 0) ----
width = hslider("Stereo Width", 0, 0, 0.5, 0.001);

// amplitude envelope with frequency-dependent decay rate
decSec = decTime * pow(440.0 / (freq + 0.001), decSlope);
env    = en.adsr(attTime, decSec, susLevel, relTime, gate);

// separate fast-decaying filter brightness envelope
fenv = en.adsr(0.0005, fDecay, 0.02, 0.06, gate);

// oscillator core: odd-heavy base + additive 3rd/5th partials
baseOsc = sqMix * os.square(freq) + (1.0 - sqMix) * os.sawtooth(freq);
core    = baseOsc + oddBoost * (os.osc(3.0 * freq) + 0.7 * os.osc(5.0 * freq));
coreN   = core / (1.0 + 0.30 * oddBoost);

// inharmonic detuned layer (rides the same envelope, decays with note)
detOsc = os.sawtooth(freq * pow(2.0, detuneCts / 1200.0));
src    = (1.0 - detuneMix) * coreN + detuneMix * detOsc;

// envelope-swept resonant low-pass
cutRaw = cutBase * pow(freq / 440.0, cutKey) * (1.0 + cutEnv * fenv);
cutOff = max(40.0, min(18000.0, cutRaw));
filt   = fi.resonlp(cutOff, 0.85, 1.0, src);

amp = env * gain * 0.44;
dlSamp = width * 0.004 * ma.SR;
right  = (1.0 - width) * filt + width * de.delay(4096, dlSamp, filt);

process = filt * amp, right * amp;

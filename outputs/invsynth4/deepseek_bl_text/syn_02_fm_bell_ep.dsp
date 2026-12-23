import("stdfaust.lib");
declare name "Synth";

// --- Standard MIDI voice controls ---
freq = hslider("freq", 440, 20, 20000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");

// --- Amplitude ADSR ---
atk  = hslider("Attack Time", 0.001, 0.001, 1.0, 0.001);
dec  = hslider("Decay Time", 0.34448, 0.01, 3.0, 0.001);
sus  = hslider("Sustain Level", 0.2003, 0.005, 1.0, 0.001);
rel  = hslider("Release Time", 0.20742, 0.01, 2.0, 0.001);

// --- Filter + filter envelope ---
cut  = hslider("Filter Cutoff", 520.4, 100, 6000, 1);
famt = hslider("Filter Env Amount", 5603, 0, 8000, 1);
fdec = hslider("Filter Decay", 0.008127, 0.005, 1.5, 0.001);
reso = hslider("Filter Resonance", 0.5, 0.5, 5.0, 0.01);

// --- Stereo / unison ---
detc = hslider("Unison Detune", 1.4, 0, 40, 0.1);
wid  = hslider("Stereo Width", 0.72626, 0, 1, 0.01);

// --- Envelopes ---
ampEnv = en.adsr(atk, dec, sus, rel, gate);
fltEnv = en.adsr(atk, fdec, 0.0, rel, gate);

// --- Odd-harmonic square core with detuned unison pair ---
dR   = 2.0 ^ (detc / 1200.0);
oscA = os.square(freq * dR);
oscB = os.square(freq / dR);
midSig = (oscA + oscB) * 0.5;
sidSig = (oscA - oscB) * 0.5;

// --- Time-varying resonant lowpass (bright attack -> dark sustain) ---
fc = min(18000.0, cut + famt * fltEnv);

sigL = (midSig + wid * sidSig) : fi.svf.lp(fc, reso);
sigR = (midSig - wid * sidSig) : fi.svf.lp(fc, reso);

process = (sigL * ampEnv * gain), (sigR * ampEnv * gain);

import("stdfaust.lib");
declare name "Synth";

// ---- MIDI voice controls ----
freq = hslider("freq", 440, 20, 20000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");

// ---- Amp ADSR: ~10 ms attack, ~4.8 dB decay to sustain, ~0.12 s release ----
aAtt = hslider("Amp Attack", 0.0047731, 0.001, 0.040, 0.001);
aDec = hslider("Amp Decay", 0.19262, 0.030, 0.500, 0.005);
aSus = hslider("Amp Sustain", 0.3, 0.300, 0.900, 0.010);
aRel = hslider("Amp Release", 0.1028, 0.030, 0.500, 0.005);

// ---- Filter: resonant 2-pole LP, attack peak ~2 kHz (boosts H4/H5), settles ~850 Hz ----
fCut = hslider("Filter Cutoff", 1669.7, 200, 2000, 1);
fKey = hslider("Filter Keytrack", 0.364, 0.0, 0.8, 0.01);
fEnv = hslider("Filter Env Depth", 2.0592, 0.0, 2.5, 0.01);   // octaves
fDec = hslider("Filter Decay", 0.5, 0.030, 0.500, 0.005);
fQ   = hslider("Filter Reson", 0.7, 0.7, 5.0, 0.01);

// ---- Oscillator: saw at attack -> duty~1/3 pulse at sustain (nulls H3/H6) ----
pWid = hslider("Pulse Width", 0.42, 0.20, 0.42, 0.002);
pMod = hslider("Pulse Width Env", 0.058181, -0.15, 0.10, 0.002);
sEnv = hslider("Saw Attack Mix", 0.45703, 0.0, 1.5, 0.01);

// ---- Output ----
wSt  = hslider("Stereo Width", 0, 0.0, 0.5, 0.005);
lvl  = hslider("Output Level", 0.7, 0.0, 1.5, 0.01);

ampEnv = en.adsr(aAtt, aDec, aSus, aRel, gate);
fltEnv = en.adsr(0.002, fDec, 0.0, aRel, gate);

ph    = os.lf_sawpos(freq);
pw    = min(0.90, max(0.08, pWid + pMod * fltEnv));
pulse = 2.0 * (ph < pw) - 1.0;
saw   = os.sawtooth(freq);
osc   = pulse + sEnv * fltEnv * (saw - pulse);

cf   = min(12000.0, max(50.0, fCut * ((freq / 440.0) ^ fKey) * (2.0 ^ (fEnv * fltEnv))));
sig  = osc : fi.resonlp(cf, fQ, 1.0);
out  = sig * ampEnv * gain * lvl;

right = out * (1.0 - wSt) + wSt * (out : de.delay(64, 24));
process = out, right;

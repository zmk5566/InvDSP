import("stdfaust.lib");
declare name "Synth";

freq = hslider("freq", 440, 20, 20000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");

atk = hslider("Amp Attack", 0.15177, 0.005, 0.55, 0.001);
dec = hslider("Amp Decay", 0.58183, 0.03, 1.5, 0.001);
sus = hslider("Amp Sustain", 0.78204, 0.15, 1, 0.001);
rel = hslider("Amp Release", 0.32257, 0.03, 1.5, 0.001);
cut = hslider("Filter Base", 1975.4, 100, 4500, 1);
track = hslider("Key Tracking", 0.034122, 0, 1.5, 0.001);
sweep = hslider("Filter Sweep", 3.2638, -2, 5, 0.001);
fdec = hslider("Filter Decay", 0.010271, 0.01, 0.85, 0.001);
resq = hslider("Resonance", 0.75763, 0.5, 6, 0.001);
detune = hslider("Unison Cents", 9.892, 0.1, 30, 0.01);
width = hslider("Stereo Width", 0.77065, 0, 1, 0.001);
blend = hslider("Oscillator Blend", 0, 0, 1, 0.001);
vdepth = hslider("Vibrato Cents", 0, 0, 25, 0.01);
level = hslider("Output Level", 0.357, 0.03, 0.95, 0.001);

ampEnv = en.adsr(atk, dec, sus, rel, gate);
filterEnv = en.adsr(0.012, fdec, 0.0, 0.12, gate);
cutoff = min(0.44 * ma.SR, max(35.0,
    cut * pow(freq / 440.0, track) * pow(2.0, sweep * filterEnv)));
pitch = freq * pow(2.0, vdepth * os.osc(5.1) / 1200.0);
ratio = pow(2.0, detune / 1200.0);

source(f) = (1.0 - blend) * os.sawtooth(f) + blend * os.osc(f);
center = source(pitch);
lower = source(pitch / ratio);
upper = source(pitch * ratio);
common = 0.42 * center + 0.29 * (lower + upper);
side = 0.29 * width * (lower - upper);
voice(x) = x : fi.resonlp(cutoff, resq, 1.0)
             : *(level * gain * ampEnv);

process = voice(common + side), voice(common - side);

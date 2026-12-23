import("stdfaust.lib");
declare name "Synth";

freq = hslider("freq", 440, 20, 20000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");

ampAtk = hslider("Amp Attack", 0.0051984, 0.0005, 0.045, 0.0001);
ampDec = hslider("Amp Decay", 0.20614, 0.025, 0.55, 0.0001);
ampSus = hslider("Amp Sustain", 0.41, 0.15, 0.95, 0.0001);
ampRel = hslider("Amp Release", 0.13318, 0.015, 0.45, 0.0001);
cutoff = hslider("Base Cutoff", 900, 250, 2800, 0.1);
tracking = hslider("Key Tracking", -0.354, -0.65, 0.8, 0.0001);
sweep = hslider("Filter Sweep", 3133.1, 400, 14000, 1);
filtAtk = hslider("Filter Attack", 0.0054809, 0.0002, 0.045, 0.0001);
filtDec = hslider("Filter Decay", 0.2007, 0.025, 0.65, 0.0001);
curve = hslider("Sweep Curvature", 1.6381, 0.35, 6, 0.001);
resQ = hslider("Filter Resonance", 1.7103, 0.55, 4.5, 0.001);
resBoost = hslider("Transient Resonance", 1.108, -0.8, 3.5, 0.001);
drive = hslider("Shaping Drive", 2.103, 0.05, 4.5, 0.001);
level = hslider("Output Level", 0.425, 0.08, 1.4, 0.0001);

ampEnv = en.adsr(ampAtk, ampDec, ampSus, ampRel, gate);
filtEnv = en.adsr(filtAtk, filtDec, 0.0, ampRel, gate);
sweepEnv = pow(max(0.0, filtEnv), curve);
keyScale = pow(freq / 440.0, tracking);
filterHz = min(0.44 * ma.SR, max(40.0, cutoff * keyScale + sweep * sweepEnv));
dynamicQ = max(0.5, resQ + resBoost * filtEnv);

source = os.sawtooth(freq);
resonant = source : fi.resonlp(filterHz, dynamicQ, 1.0);
shaped = ma.tanh(drive * resonant) / ma.tanh(drive);
voice = shaped * ampEnv * gain * level;

process = voice <: _, _;

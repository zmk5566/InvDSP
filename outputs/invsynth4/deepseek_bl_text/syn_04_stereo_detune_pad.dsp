import("stdfaust.lib");
declare name "Synth";

freq = hslider("freq", 440, 20, 20000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");

// ADSR: attack capped ~0.4s so peak lands inside note; moderate decay/sustain
atk = hslider("Attack", 0.4, 0.001, 0.4, 0.001);
dec = hslider("Decay", 0.32389, 0.01, 1.5, 0.01);
sus = hslider("Sustain", 0.3687, 0.0, 1.0, 0.01);
rel = hslider("Release", 0.25586, 0.01, 1.0, 0.01);

// Oscillator / stereo
oscMix = hslider("Osc Mix", 0.014476, 0.0, 1.0, 0.01);        // saw -> square
h3Amt = hslider("Third Harmonic", 0.92069, 0.0, 1.0, 0.01);  // attack-only odd partial
detune = hslider("Detune", 0.0029197, 0.0, 0.03, 0.0001);
spread = hslider("Stereo Spread", 0, 0.0, 1.0, 0.01);

// Resonant lowpass + envelopes
cutoff = hslider("Cutoff", 848.54, 60, 8000, 1);
resQ = hslider("Resonance", 0.7, 0.7, 10.0, 0.01);
envAmt = hslider("Filter Env Amount", 0.81631, 0.0, 1.0, 0.01);
filtSus = hslider("Filter Sustain", 0.074631, 0.0, 1.0, 0.01);
noiseAmt = hslider("Noise Amount", 0.31338, 0.0, 0.5, 0.001);

ampEnv = en.adsr(atk, dec, sus, rel, gate);
filtEnv = en.adsr(0.005, dec * 0.5, filtSus, rel, gate);
nEnv = en.adsr(0.001, 0.08, 0.0, 0.08, gate);
h3Env = en.adsr(0.004, 0.22, 0.0, 0.22, gate); // quick decay: odd harmonic only at attack

fL = freq * (1.0 + detune);
fR = freq * (1.0 - detune);
oscL = (1.0 - oscMix) * os.sawtooth(fL) + oscMix * os.square(fL);
oscR = (1.0 - oscMix) * os.sawtooth(fR) + oscMix * os.square(fR);

// Explicit 3rd harmonic (odd) which is strong at attack, absent at sustain
h3L = os.osc(3.0 * fL) * h3Amt * h3Env;
h3R = os.osc(3.0 * fR) * h3Amt * h3Env;

nzL = no.noise * noiseAmt * nEnv;
nzR = (no.noise : @(17)) * noiseAmt * nEnv;

// Mid/side stereo (no Haas delay: keep L/R correlated)
midSig = 0.5 * (oscL + oscR) + 0.5 * (h3L + h3R);
sideSig = 0.5 * (oscL - oscR) + 0.5 * (h3L - h3R);
preL = midSig + spread * sideSig + nzL;
preR = midSig - spread * sideSig + nzR;

fcSig = cutoff * (1.0 + envAmt * 8.0 * filtEnv);
fcSmooth = si.smoo(fcSig);
fcClamp = max(60.0, min(fcSmooth, 16000.0));
lpL = fi.svf.lp(fcClamp, resQ);
lpR = fi.svf.lp(fcClamp, resQ);

// Fixed +4 dB output trim to centre overall RMS on target
sL = preL : lpL : *(ampEnv * gain * 0.62);
sR = preR : lpR : *(ampEnv * gain * 0.62);

process = sL, sR;

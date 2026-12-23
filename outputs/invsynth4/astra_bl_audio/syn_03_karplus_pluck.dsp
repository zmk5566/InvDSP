import("stdfaust.lib");
declare name "Synth";

freq = hslider("freq", 440, 20, 20000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");

level = hslider("Voice Level", 0.21596, 0.08, 0.55, 0.0005);
atk = hslider("Attack Time", 0.00030397, 0.00002, 0.008, 0.00001);
rel = hslider("Release Time", 0.097869, 0.015, 0.25, 0.0001);
damp = hslider("String Decay", 1.6935, 0.5, 5, 0.005);
track = hslider("Decay Tracking", 3.0335, 1, 3.5, 0.005);
baseLoss = hslider("Bass Damping", 0.35, 0, 1.5, 0.005);
slope = hslider("Spectral Slope", 0.48572, 0.05, 1.1, 0.002);
even = hslider("Even Strength", 0.52896, 0.08, 0.8, 0.002);
pickup = hslider("Excitation Position", 0.1844, 0.08, 0.45, 0.0005);
accent = hslider("Excitation Depth", 0.13452, 0, 0.95, 0.002);
loss = hslider("Overtone Loss", 0.15613, 0.025, 0.6, 0.001);
power = hslider("Loss Exponent", 1.9631, 1.2, 3, 0.005);
brite = hslider("Brightness", 4087.1, 1600, 7500, 1);
pan = hslider("Stereo Balance", 0, -1, 1, 0.001);

trigger = gate > gate';
age = (+(1.0) : *(1.0-trigger)) ~ _ : /(ma.SR);
ratio = freq / 440.0;
amp = en.asr(atk, 1.0, rel, gate);
body = exp(0.0 - age * (baseLoss + damp * pow(ratio, track)));
cutoff = brite * pow(ratio, 0.17);

partial(k) = os.osc(freq * k) * weight * excitation * decay * rolloff * audible
with {
    parity = select2(k % 2, even, 1.0);
    weight = parity * pow(k, 0.0 - slope);
    shape = sin(ma.PI * pickup * (k-1));
    excitation = 1.0 + accent * shape * shape;
    decay = exp(0.0 - age * loss * (pow(k, power) - 1.0) * pow(ratio, 1.72));
    rolloff = 1.0 / sqrt(1.0 + pow(k * freq / cutoff, 14.0));
    audible = max(0.0, min(1.0, (0.48 * ma.SR - k * freq) / 1000.0));
};

voice = sum(i, 40, partial(i+1)) * amp * body * gain * level;
process = voice * sqrt(1.0-pan), voice * sqrt(1.0+pan);

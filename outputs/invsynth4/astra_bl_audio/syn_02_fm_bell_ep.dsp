import("stdfaust.lib");
declare name "Synth";

freq = hslider("freq", 440, 20, 20000, 0.01);
gain = hslider("gain", 0.5, 0, 1, 0.01);
gate = button("gate");

atk = hslider("Attack", 0.02496, 0.004, 0.04, 0.0001);
dec = hslider("Decay", 0.419, 0.2, 0.95, 0.001);
sus = hslider("Sustain", 0.214, 0.06, 0.5, 0.001);
rel = hslider("Release", 0.29, 0.08, 0.6, 0.001);
bend = hslider("Pitch Ratio", 1.012, 0.2, 3.0, 0.001);
bendtime = hslider("Sweep Duration", 0.17, 0.06, 0.32, 0.0001);
curve = hslider("Sweep Curve", 2.4975, 0.6, 6.0, 0.001);
third = hslider("Third Harmonic", 0.163, 0.02, 0.35, 0.0001);
burst = hslider("Third Attack", 0.32, 0.02, 0.85, 0.0001);
fifth = hslider("Fifth Harmonic", 0.0292, 0.0, 0.065, 0.0001);
bright = hslider("Tone Decay", 0.1816, 0.025, 0.3, 0.0001);
track = hslider("Tone Tracking", 0.05, 0.0, 5.0, 0.001);
spread = hslider("Stereo Phase", 0.151, 0.15, 0.275, 0.0001);
level = hslider("Output Level", 0.425, 0.18, 0.75, 0.001);

trigger = gate > gate';
age = (+(1) : *(1.0-trigger)) ~ _;
timeSec = age/ma.SR;
ramp = max(0.0, 1.0-timeSec/bendtime);
sweep = pow(ramp, curve);
pitch = freq*(1.0+bend*sweep);
phase = os.phasor(1.0, pitch);
tone = exp(0.0-timeSec/bright);
keyscale = min(1.05, pow(freq/440.0, track));
hthree = third*keyscale + burst*tone;
hfive = fifth*keyscale + 0.21*burst*tone*tone;
amp = en.adsr(atk, dec, sus, rel, gate);
wave(p) = sin(x) + hthree*sin(3.0*x) + hfive*sin(5.0*x)
with {
    x = 2.0*ma.PI*p;
};
voice(p) = wave(p)*amp*gain*level;
process = voice(phase-0.5*spread), voice(phase+0.5*spread);

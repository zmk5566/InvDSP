import("stdfaust.lib");
declare name "Effect";

outGain = hslider("Output Gain dB", -3.2742, -12.0, 6.0, 0.01);
bassGain = hslider("Bass Peak Gain dB", 0.54976, -6.0, 6.0, 0.01);
bassFreq = hslider("Bass Peak Frequency Hz", 110.1, 35.0, 250.0, 0.1);
bassQ = hslider("Bass Peak Q", 0.55803, 0.25, 4.0, 0.01);
midGain = hslider("Presence Gain dB", 0.8, -6.0, 6.0, 0.01);
midFreq = hslider("Presence Frequency Hz", 2105, 400.0, 4500.0, 1.0);
midQ = hslider("Presence Q", 0.25, 0.25, 4.0, 0.01);
cutoff = hslider("Lowpass Cutoff Hz", 4464.1, 1000.0, 14000.0, 1.0);
filterQ = hslider("Lowpass Resonance Q", 0.72, 0.35, 2.5, 0.001);
drive = hslider("Soft Saturation Drive", 0.25, 0.001, 3.0, 0.001);
lfoRate = hslider("Amplitude LFO Rate Hz", 3.71, 0.1, 12.0, 0.001);
lfoDepth = hslider("Amplitude LFO Depth", 0.33639, 0.0, 0.65, 0.001);
lfoPhase = hslider("Amplitude LFO Phase Degrees", 60.942, -180.0, 180.0, 0.1);
stereoPhase = hslider("Stereo LFO Offset Degrees", 115.8, -180.0, 180.0, 0.1);

cycle = os.phasor(1.0, lfoRate);
wave(offset) = sin(2.0 * ma.PI * (cycle + (lfoPhase + offset) / 360.0));
amplitude(offset) = 1.0 + lfoDepth * wave(offset);
safeCutoff = min(cutoff, 0.45 * ma.SR);
saturate(x) = ma.tanh(drive * x) / drive;

tone = fi.peak_eq(bassGain, bassFreq, bassFreq / bassQ)
     : fi.peak_eq(midGain, midFreq, midFreq / midQ)
     : saturate
     : fi.resonlp(safeCutoff, filterQ, 1.0);

channel(offset) = tone : *(ba.db2linear(outGain) * amplitude(offset));

process = channel(0.0), channel(stereoPhase);

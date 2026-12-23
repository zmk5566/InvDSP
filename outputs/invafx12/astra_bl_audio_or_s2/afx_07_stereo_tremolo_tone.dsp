import("stdfaust.lib");
declare name "Effect";

gain = hslider("Output Gain dB", -3.4, -12, 6, 0.01);
bassFreq = hslider("Bass Center Hz", 132.05, 35, 200, 1);
bassGain = hslider("Bass Gain dB", 0.91, -6, 8, 0.01);
bassQ = hslider("Bass Q", 0.25, 0.25, 4, 0.01);

midFreq = hslider("Presence Center Hz", 2782.3, 400, 4000, 1);
midGain = hslider("Presence Gain dB", 1.1, -8, 8, 0.01);
midQ = hslider("Presence Q", 0.28436, 0.25, 4, 0.01);

cutoff = hslider("Lowpass Cutoff Hz", 5275.4, 1500, 14000, 1);
poleMix = hslider("Lowpass Extra Pole Mix", 0.72054, 0, 1, 0.001);
extraFreq = hslider("Extra Pole Cutoff Hz", 7100.8, 1800, 18000, 1);

rate = hslider("AM Rate Hz", 3.71, 0.2, 12, 0.001);
depth = hslider("AM Depth", 0.33287, 0, 0.65, 0.001);
phase = hslider("AM Phase Cycles", 0.255, 0, 1, 0.001);
spread = hslider("AM Stereo Phase Offset", 0.24692, -0.5, 0.5, 0.001);

accum = (+(rate / ma.SR) : ma.frac) ~ _;
lfo(offset) = sin(2.0 * ma.PI * (accum + phase + offset));
extraPole(x) = (1.0 - poleMix) * x
             + poleMix * (x : fi.lowpass(1, extraFreq));

tone = fi.peak_eq_cq(bassGain, bassFreq, bassQ)
     : fi.peak_eq_cq(midGain, midFreq, midQ)
     : fi.lowpass(2, cutoff)
     : extraPole;

channel(offset) = tone
                : *(ba.db2linear(gain) * (1.0 + depth * lfo(offset)));

process = channel(0.0), channel(spread);

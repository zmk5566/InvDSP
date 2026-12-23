import("stdfaust.lib");
declare name "Effect";

threshold = hslider("Compression Threshold dB", -31.753, -60, -5, 0.1);
ratio = hslider("Compression Ratio", 5.8558, 1, 30, 0.05);
attack = hslider("Attack ms", 43.048, 0.1, 100, 0.1) * 0.001;
release = hslider("Release ms", 16.694, 5, 800, 1) * 0.001;
knee = hslider("Soft Knee dB", 0.42783, 0.1, 24, 0.1);
makeup = hslider("Output Gain dB", -1.8151, -24, 18, 0.1);
link = hslider("Stereo Link", 0.95683, 0, 1, 0.001);

rate = hslider("AM Rate Hz", 1.3007, 0.1, 8, 0.001);
depth = hslider("AM Depth", 0, 0, 0.95, 0.001);
phase = hslider("AM Phase Cycles", 0.042122, 0, 1, 0.001);
cycle = (+(rate / ma.SR) : ma.frac) ~ _;
amplitude = 1.0 + depth * sin(2.0 * ma.PI * (cycle + phase));

peakFreq = hslider("Mid Peak Frequency Hz", 737.44, 250, 750, 1);
peakGain = hslider("Mid Peak Gain dB", -1.4864, -8, 10, 0.1);
peakQ = hslider("Mid Peak Q", 6.3014, 0.3, 12, 0.01);
dipFreq = hslider("Mid Dip Frequency Hz", 963, 550, 1600, 1);
dipGain = hslider("Mid Dip Gain dB", 0.35847, -10, 6, 0.1);
airGain = hslider("High Shelf Gain dB", -3.1084, -8, 10, 0.1);

tone = fi.peak_eq_cq(peakGain, peakFreq, peakQ)
     : fi.peak_eq_cq(dipGain, dipFreq, 3.0)
     : fi.high_shelf(airGain, 6500);

over(x) = max(0.0, x-knee*0.5)
        + pow(min(knee, max(0.0, x+knee*0.5)), 2.0)/(2.0*knee);
gain(env) = ba.db2linear(makeup - (1.0-1.0/ratio)
          * over(ba.linear2db(max(0.0000001, env))-threshold));

compress(left,right) = left * gain(detL) * amplitude,
                       right * gain(detR) * amplitude
with {
    envL = abs(left) : an.amp_follower_ar(attack, release);
    envR = abs(right) : an.amp_follower_ar(attack, release);
    shared = max(envL, envR);
    detL = (1.0-link)*envL + link*shared;
    detR = (1.0-link)*envR + link*shared;
};

process = compress : (tone, tone);

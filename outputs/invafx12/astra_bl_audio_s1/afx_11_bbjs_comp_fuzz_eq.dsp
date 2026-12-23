import("stdfaust.lib");
declare name "Effect";

threshold = hslider("Compression Threshold dB", -25, -55, -5, 0.1);
ratio = hslider("Compression Ratio", 2.825, 1, 16, 0.01);
attack = hslider("Attack ms", 41.062, 0.1, 80, 0.1);
release = hslider("Release ms", 52.453, 10, 600, 1);
drive = hslider("Saturation Drive dB", 15.08, 0, 24, 0.1);
bassGain = hslider("Bass Shelf Gain dB", 0.22, -15, 8, 0.1);
bassFreq = hslider("Bass Shelf Frequency Hz", 100.47, 60, 900, 1);
peakGain = hslider("Mid Peak Gain dB", 8.5, -4, 20, 0.1);
peakFreq = hslider("Mid Peak Frequency Hz", 1116.3, 350, 3000, 1);
peakQ = hslider("Mid Peak Quality", 1.15, 0.2, 6, 0.01);
cutoff = hslider("Lowpass Frequency Hz", 3133.3, 800, 12000, 1);
width = hslider("Stereo Width", 1.178, 0.5, 2.2, 0.01);
rate = hslider("Amplitude LFO Rate Hz", 0.98, 0.1, 6, 0.001);
depth = hslider("Amplitude LFO Depth", 0.061, 0, 0.85, 0.001);
phase = hslider("Amplitude LFO Phase Cycles", 0.085, 0, 1, 0.001);
outputGain = hslider("Output Gain dB", 5, -18, 24, 0.1);

tone = fi.low_shelf(bassGain,bassFreq)
     : fi.peak_eq_cq(peakGain,peakFreq,peakQ)
     : fi.lowpass(2,cutoff);

compressor(l,r) = l*g,r*g
with {
    detector = max(abs(l),abs(r)) : an.amp_follower_ar(attack*0.001,release*0.001);
    level = 20*log10(max(detector,0.000001));
    reduction = max(0,level-threshold)*(1-1/ratio);
    g = ba.db2linear(0-reduction);
};

saturate(x) = ma.tanh(x*k)/k
with {
    k = ba.db2linear(drive);
};

widen(l,r) = l+delta,r-delta
with {
    delta = (l-r)*(width-1)*0.5;
};

cycle = (+(rate/ma.SR) : ma.frac) ~ _;
amplitude = (1+depth*sin(2*ma.PI*(cycle+phase)))*ba.db2linear(outputGain);

process = compressor : (saturate,saturate) : (tone,tone)
        : widen : (*(amplitude),*(amplitude));

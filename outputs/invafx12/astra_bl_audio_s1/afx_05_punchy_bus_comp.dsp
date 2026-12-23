import("stdfaust.lib");
declare name "Effect";

threshold = hslider("Compressor Threshold dB", -27, -55, 0, 0.1);
ratio = hslider("Compressor Ratio", 4.5, 1, 30, 0.05);
attack = hslider("Compressor Attack ms", 9.508, 0.1, 100, 0.1) * 0.001;
release = hslider("Compressor Release ms", 26.042, 5, 800, 1) * 0.001;
knee = hslider("Compressor Knee dB", 0.6225, 0.1, 24, 0.1);
outGain = hslider("Output Gain dB", -1.5, -24, 15, 0.05);

peakFreq = hslider("Mid Peak Frequency Hz", 577, 200, 750, 1);
peakGain = hslider("Mid Peak Gain dB", 2, -8, 9, 0.05);
peakBW = hslider("Mid Peak Bandwidth Hz", 162.83, 30, 800, 1);
dipFreq = hslider("Mid Dip Frequency Hz", 593.75, 550, 1800, 1);
dipGain = hslider("Mid Dip Gain dB", -1.375, -9, 6, 0.05);
shelfFreq = hslider("Treble Shelf Frequency Hz", 6000, 2000, 16000, 10);
shelfGain = hslider("Treble Shelf Gain dB", 1.8, -6, 9, 0.05);

lfoRate = hslider("Amplitude LFO Rate Hz", 1.4281, 0.1, 6, 0.01);
lfoDepth = hslider("Amplitude LFO Depth", 0.02282, 0, 0.95, 0.001);
lfoPhase = hslider("Amplitude LFO Phase Cycles", 0.050403, 0, 1, 0.001);

phaseInc = lfoRate / ma.SR;
phaseAcc = (+(phaseInc) : ma.frac) ~ _;
tremolo = 1.0 + lfoDepth * sin(2.0 * ma.PI * (phaseAcc + lfoPhase));

softOver(x) = max(0.0, x - knee * 0.5)
    + pow(min(knee, max(0.0, x + knee * 0.5)), 2.0) / (2.0 * knee);

tone = fi.peak_eq(peakGain, peakFreq, peakBW)
    : fi.peak_eq(dipGain, dipFreq, dipFreq * 0.32)
    : fi.high_shelf(shelfGain, shelfFreq);

linkedComp(left, right) = left * gain, right * gain
with {
    detector = max(abs(left), abs(right)) : an.amp_follower_ar(attack, release);
    level = ba.linear2db(max(0.0000001, detector));
    reduction = (1.0 - 1.0 / ratio) * softOver(level - threshold);
    gain = ba.db2linear(outGain - reduction) * tremolo;
};

process = linkedComp : (tone, tone);

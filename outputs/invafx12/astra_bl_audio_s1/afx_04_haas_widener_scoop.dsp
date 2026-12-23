import("stdfaust.lib");
declare name "Effect";

outGain = hslider("01 Output Gain dB", -4.75, -12, 4, 0.01);
hpFreq = hslider("02 Highpass Frequency Hz", 25, 25, 220, 0.1);
lowGain = hslider("03 Low Shelf Gain dB", -0.2, -12, 8, 0.01);
lowFreq = hslider("04 Low Shelf Frequency Hz", 128.58, 60, 600, 0.1);
dipGain = hslider("05 Mid Bell Gain dB", -6.05, -15, 3, 0.01);
dipFreq = hslider("06 Mid Bell Frequency Hz", 555, 220, 1300, 0.1);
dipQ = hslider("07 Mid Bell Q", 0.92437, 0.25, 4, 0.001);
highGain = hslider("08 High Shelf Gain dB", 6.1, -3, 14, 0.01);
highFreq = hslider("09 High Shelf Frequency Hz", 2870, 800, 7500, 1);

phaseFreq = hslider("10 Right Phase Corner Hz", 745.96, 50, 4000, 0.1);
delayMs = hslider("11 Interchannel Delay ms", 5.456, 0, 6, 0.001);
crossAmt = hslider("12 Output Negative Crossfeed", 0, 0, 0.65, 0.001);
lfoRate = hslider("13 Stereo LFO Rate Hz", 1.267, 0.1, 8, 0.001);
lfoDepth = hslider("14 Delay Modulation Depth ms", 0, 0, 0.6, 0.0001);
lfoPhase = hslider("15 Stereo LFO Phase Cycles", 0.30131, 0, 1, 0.0001);
drive = hslider("16 Soft Saturation Drive", 0.45, 0, 3, 0.001);

tone = fi.highpass(2, hpFreq)
     : fi.low_shelf(lowGain, lowFreq)
     : fi.peak_eq_cq(dipGain, dipFreq, dipQ)
     : fi.high_shelf(highGain, highFreq);

softSat(x) = x / sqrt(1.0 + drive * drive * x * x);
wave = sin(2.0 * ma.PI * (os.phasor(1.0, lfoRate) + lfoPhase));
delaySamples = max(0.0, delayMs + lfoDepth * wave) * ma.SR * 0.001;
phaseTan = tan(ma.PI * phaseFreq / ma.SR);
phaseCoef = (phaseTan - 1.0) / (phaseTan + 1.0);
phaseFilter = (+ ~ *(0.0 - phaseCoef)) <: *(phaseCoef), mem : +;

rightPath = phaseFilter : *(-1.0) : de.fdelay(512, delaySamples);
level = ba.db2linear(outGain) / sqrt(1.0 + crossAmt * crossAmt);
stereoField(left, right) =
    (left - crossAmt * right) * level,
    (right - crossAmt * left) * level;

process = (tone, tone) : (softSat, softSat)
        : (_, rightPath) : stereoField;

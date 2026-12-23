import("stdfaust.lib");
declare name "Effect";

// ---------------- Tunable parameters ----------------
inGainDb  = hslider("Input Gain dB", 0.58633, -24.0, 12.0, 0.1) : ba.db2linear;
hpFreq    = hslider("Highpass Freq Hz", 38.576, 20.0, 400.0, 1.0);
lsGain    = hslider("Low Shelf Gain dB", 0.4, -24.0, 6.0, 0.1);
lsFreq    = hslider("Low Shelf Freq Hz", 157.65, 80.0, 600.0, 1.0);
pkFreq    = hslider("Mid Notch Freq Hz", 591.94, 150.0, 2500.0, 1.0);
pkGain    = hslider("Mid Notch Gain dB", -8.1467, -24.0, 3.0, 0.1);
pkBW      = hslider("Mid Notch Bandwidth Hz", 953.88, 40.0, 1200.0, 1.0);
hsFreq    = hslider("High Shelf Freq Hz", 2731.9, 1500.0, 12000.0, 10.0);
hsGain    = hslider("High Shelf Gain dB", 5, -12.0, 18.0, 0.1);
outGainDb = hslider("Output Gain dB", -4, -36.0, 12.0, 0.1) : ba.db2linear;

sideGain  = hslider("Side Gain", 1.1162, 0.0, 4.0, 0.01);
sidePol   = hslider("Side Polarity", 0, 0.0, 1.0, 0.01);
sideDlyMs = hslider("Side Delay ms", 0, 0.0, 5.0, 0.01) * 0.001 * ma.SR;
lfoRateHz = hslider("Stereo LFO Rate Hz", 1.7257, 0.05, 8.0, 0.01);
lfoDepth  = hslider("Stereo LFO Depth", 0.014367, 0.0, 0.9, 0.005);

cmpThreshDb = hslider("Comp Threshold dB", -20.675, -48.0, 0.0, 0.1);
cmpRatio    = hslider("Comp Ratio", 1.065, 1.0, 12.0, 0.1);
cmpRelMs    = hslider("Comp Release ms", 74.503, 20.0, 1000.0, 1.0);

// ---------------- Spectral shaping (stereo-linked) ----------------
eqChain = fi.highpass(2, hpFreq)
        : fi.lowshelf(3, lsGain, lsFreq)
        : fi.peak_eq(pkGain, pkFreq, pkBW)
        : fi.highshelf(3, hsGain, hsFreq);

proc = eqChain
     : *(inGainDb)
     : co.compressor_mono(cmpRatio, cmpThreshDb, 0.005, cmpRelMs * 0.001)
     : *(outGainDb);

// ---------------- Mid/Side decorrelating widener ----------------
splitMS(l, r) = (l + r) * 0.5, (l - r) * 0.5;
joinMS(m, s)  = m + s, m - s;

sideProc(s) = s * sideGain * polSign * (1.0 + lfoDepth * os.osc(lfoRateHz))
            : de.fdelay(256, sideDlyMs)
with {
    polSign = 1.0 - 2.0 * sidePol;
};

widen(m, s) = m, sideProc(s);

process = _,_
        : (proc, proc)
        : splitMS
        : widen
        : joinMS;

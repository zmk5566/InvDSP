import("stdfaust.lib");
declare name "Effect";

// ---------- Spectral tilt / tone shaping (bright, low-cut, airy) ----------
hpFreq   = hslider("EQ HP Cutoff Hz", 28.628, 25, 1200, 1);
lsGain   = hslider("EQ LowShelf Gain dB", -2.1844, -36, 0, 0.1);
lsFreq   = hslider("EQ LowShelf Freq Hz", 290.26, 30, 800, 1);
pkGain   = hslider("EQ Peak Gain dB", 6, -18, 24, 0.1);
pkFreq   = hslider("EQ Peak Freq Hz", 1396.8, 600, 14000, 1);
pkBw     = hslider("EQ Peak Bandwidth Hz", 11911, 400, 16000, 1);
hsGain   = hslider("EQ HighShelf Gain dB", 7.4467, -24, 24, 0.1);
hsFreq   = hslider("EQ HighShelf Freq Hz", 5998.6, 800, 14000, 1);

// ---------- Transient-preserving dynamics (slow attack / fast release) ----------
cRatio   = hslider("Comp Ratio", 4.0662, 1, 40, 0.01);
cThresh  = hslider("Comp Threshold dB", -26, -70, 0, 0.1);
cAtt     = hslider("Comp Attack s", 0.047575, 0.003, 0.5, 0.0005);
cRel     = hslider("Comp Release s", 0.003, 0.003, 0.5, 0.0005);
outGain  = hslider("Output Gain dB", -5, -60, 12, 0.1);

// ---------- Stereo widening (M/S only, no delay / no tail) ----------
width    = hslider("Stereo Width", 1.2007, 0.6, 2.0, 0.01);

// ---------- Amplitude modulation ----------
lfoRate  = hslider("AM LFO Rate Hz", 1.6919, 0.4, 2.5, 0.001);
lfoDepth = hslider("AM LFO Depth", 0, 0, 1.2, 0.001);

// ---------- Asymmetric saturation with parallel blend ----------
satDrive = hslider("Sat Drive", 5.14, 1, 20, 0.01);
satBias  = hslider("Sat Bias", 0, 0, 0.6, 0.001);
satMix   = hslider("Sat Mix", 0.94, 0, 1, 0.001);

eq = fi.highpass(2, hpFreq)
   : fi.low_shelf(lsGain, lsFreq)
   : fi.peak_eq(pkGain, pkFreq, pkBw)
   : fi.high_shelf(hsGain, hsFreq);

comp = co.compressor_stereo(cRatio, cThresh, cAtt, cRel);

widen(l, r) = (0.5 * (l + r) + 0.5 * width * (l - r),
               0.5 * (l + r) - 0.5 * width * (l - r));

tremAmp = 1.0 + 0.5 * lfoDepth * os.osc(lfoRate);

sat(x) = (1.0 - satMix) * x
       + satMix * (ma.tanh(x * satDrive + satBias) - ma.tanh(satBias)) / satDrive;

outg = *(ba.db2linear(outGain));
dcln = fi.highpass(1, 20);

process = (eq, eq)
        : comp
        : widen
        : (_ * tremAmp, _ * tremAmp)
        : (sat, sat)
        : (dcln, dcln)
        : (outg, outg);

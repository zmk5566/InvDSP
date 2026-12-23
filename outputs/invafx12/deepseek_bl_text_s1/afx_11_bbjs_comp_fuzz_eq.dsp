import("stdfaust.lib");

declare name "Effect";

// ---- Parameters ----
preGain       = hslider("PreGain", 1.8228, 0.1, 4.0, 0.01);
satDrive      = hslider("SatDrive", 0.97731, 0.1, 12.0, 0.01);
comp1Ratio    = hslider("Comp1Ratio", 1, 1.0, 20.0, 0.1);
comp1Thresh   = hslider("Comp1Thresh", -18, -50.0, 0.0, 0.1);
comp2Ratio    = hslider("Comp2Ratio", 6.486, 1.0, 20.0, 0.1);
comp2Thresh   = hslider("Comp2Thresh", -8, -50.0, 0.0, 0.1);
lowShelfGain  = hslider("LowShelfGain", -2.84, -30.0, 6.0, 0.1);
lowShelfFreq  = hslider("LowShelfFreq", 235.2, 60.0, 500.0, 1.0);
peakGain      = hslider("PeakGain", 8.04, -12.0, 12.0, 0.1);
peakFreq      = hslider("PeakFreq", 1091, 400.0, 3000.0, 1.0);
highShelfGain = hslider("HighShelfGain", -21.6, -45.0, 0.0, 0.1);
highShelfFreq = hslider("HighShelfFreq", 2962.5, 1000.0, 12000.0, 1.0);
lpCutoff      = hslider("LPCutoff", 9376, 1500.0, 16000.0, 10.0);
width         = hslider("StereoWidth", 0.97742, 0.5, 2.5, 0.01);
lfoRate       = hslider("LfoRate", 1.1315, 0.85, 1.15, 0.005);
lfoDepth      = hslider("LfoDepth", 0.11501, 0.10, 0.90, 0.01);
outGain       = hslider("OutGain", 1.2451, 0.1, 4.0, 0.01);

// ---- Stages ----
sat(x) = ma.tanh(x * satDrive) / satDrive;
pre    = par(i, 2, *(preGain) : sat);

comp1  = co.compressor_stereo(comp1Ratio, comp1Thresh, 0.02, 0.30);
comp2  = co.compressor_stereo(comp2Ratio, comp2Thresh, 0.005, 0.10);
comp   = comp1 : comp2;

eqch   = fi.low_shelf(lowShelfGain, lowShelfFreq)
       : fi.peak_eq(peakGain, peakFreq, 400.0)
       : fi.high_shelf(highShelfGain, highShelfFreq)
       : fi.lowpass(8, lpCutoff);
tone   = par(i, 2, eqch);

widen(l, r) = m + s * width, m - s * width
with {
    m = (l + r) * 0.5;
    s = (l - r) * 0.5;
};

lfo     = os.osc(lfoRate) * 0.5 + 0.5;
trem    = 1.0 - lfoDepth * lfo;
tremolo = par(i, 2, *(trem));
post    = par(i, 2, *(outGain));

process = pre : comp : tone : widen : tremolo : post;

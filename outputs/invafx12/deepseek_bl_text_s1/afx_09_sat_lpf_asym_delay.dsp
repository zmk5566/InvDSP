import("stdfaust.lib");
declare name "Effect";

lpCut       = hslider("Lowpass Cutoff Hz", 1612.4, 300, 5000, 1);
pkGain      = hslider("Peak 500 Gain dB", 0.67315, -6, 6, 0.1);
pkFreq      = hslider("Peak Freq Hz", 589.4, 300, 800, 1);
compTh      = hslider("Comp Threshold dB", -29.2, -40, 0, 0.5);
compRat     = hslider("Comp Ratio", 1.0075, 1, 8, 0.05);
compAtt     = hslider("Comp Attack s", 0.024457, 0.0005, 0.05, 0.0005);
compRel     = hslider("Comp Release s", 0.2544, 0.02, 0.5, 0.005);
makeup      = hslider("Makeup Gain dB", 0, -12, 12, 0.1);
amRate      = hslider("AM Rate Hz", 3.222, 0.2, 4, 0.01);
amDepth     = hslider("AM Depth", 0.0074054, 0, 0.6, 0.005);
sideGain    = hslider("Stereo Side Gain", 1.103, 0.5, 3, 0.01);
echoTimeL   = hslider("Echo Time L ms", 48.66, 30, 60, 0.1);
echoTimeR   = hslider("Echo Time R ms", 94, 70, 120, 0.1);
echoFeed    = hslider("Echo Feedback", 0.75875, 0.2, 0.95, 0.005);
echoMix     = hslider("Echo Mix", 0.24021, 0, 1, 0.005);

baseL = echoTimeL * 0.001 * ma.SR;
baseR = echoTimeR * 0.001 * ma.SR;

peakMono   = fi.peak_eq_cq(pkGain, pkFreq, 1.4);
lpMono     = fi.lowpass(4, lpCut);
compMono   = co.compressor_mono(compRat, compTh, compAtt, compRel) : *(ba.db2linear(makeup));

peak2   = peakMono, peakMono;
lp2     = lpMono, lpMono;
comp2   = compMono, compMono;

lfo    = sin(6.283185307179586 * os.phasor(1.0, amRate));
amgain = 1.0 + amDepth * lfo;

widen(l, r) = (m + sw, m - sw)
with {
    m  = 0.5 * (l + r);
    s  = 0.5 * (l - r);
    sw = s * sideGain * (1.0 + 0.5 * amDepth * lfo);
};

amap(l, r) = (l * amgain, r * amgain);

echoCh(x, base, r1, r2, r3, r4, w1, w2, w3, w4) =
    (1.0 - echoMix) * x + echoMix * (w1 * t1 + w2 * t2 + w3 * t3 + w4 * t4)
with {
    fb = x : + ~ (de.fdelay(65536, base) : *(echoFeed));
    t1 = fb : de.fdelay(65536, base * r1);
    t2 = fb : de.fdelay(65536, base * r2);
    t3 = fb : de.fdelay(65536, base * r3);
    t4 = fb : de.fdelay(65536, base * r4);
};

echo2(l, r) = (
    echoCh(l, baseL, 1.0, 2.48, 3.26, 3.91, 0.62, 0.54, 0.58, 0.73),
    echoCh(r, baseR, 1.0, 2.66, 3.09, 3.43, 0.58, 0.65, 0.96, 0.65)
);

process = _,_ : peak2 : lp2 : comp2 : widen : amap : echo2;

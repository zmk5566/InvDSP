import("stdfaust.lib");
declare name "Effect";

hpF   = hslider("HP Freq Hz",       140.63,     20,   600, 1);
lpF   = hslider("LP Freq Hz",      3706.3,   1000, 18000, 1);
pkF   = hslider("Peak Freq Hz",    2149.6,    200,  6000, 1);
pkG   = hslider("Peak Gain dB",       -3.8322,    -12,    12, 0.1);
pkB   = hslider("Peak BW Hz",       246.05,    100,  4000, 10);
sideG = hslider("Side Gain",        0.78,      0,     3, 0.01);
cRat  = hslider("Comp Ratio",         1,      1,    20, 0.1);
cThr  = hslider("Comp Thresh dB",   -30,    -60,     0, 0.5);
cAtt  = hslider("Comp Attack s",   0.016447,  0.001,   0.1, 0.001);
cRel  = hslider("Comp Release s",   0.074888,   0.01,     1, 0.005);
rFb1  = hslider("Rev Comb Fb",      0.75806,      0,  0.95, 0.01);
rFb2  = hslider("Rev AP Fb",        0.806,      0,   0.9, 0.01);
rDamp = hslider("Rev Damp",         0.48659,      0,     1, 0.01);
rSpr  = hslider("Rev Spread smp",    23,      0,    50, 1);
rWet  = hslider("Rev Mix",          0.39745,      0,     1, 0.01);
outG  = hslider("Out Gain dB",       -3,    -24,     6, 0.1);

eq = fi.highpass(2, hpF) : fi.peak_eq(pkG, pkF, pkB) : fi.lowpass(2, lpF);

aM = 0.5*(1 + sideG);
bM = 0.5*(1 - sideG);

widen = _,_ <: (_,_), (_,_)
      : (*(aM), *(bM), *(bM), *(aM))
      : (+, +);

comp = co.compressor_mono(cRat, cThr, cAtt, cRel),
       co.compressor_mono(cRat, cThr, cAtt, cRel);

revb = re.stereo_freeverb(rFb1, rFb2, rDamp, rSpr);

revmix = _,_ <: (_,_), revb
       : (_, _, *(rWet), *(rWet))
       : ro.cross2
       : (+, +);

outAmp = 10 ^ (outG / 20);

process = _,_ : (eq, eq) : widen : comp : revmix : (*(outAmp), *(outAmp));

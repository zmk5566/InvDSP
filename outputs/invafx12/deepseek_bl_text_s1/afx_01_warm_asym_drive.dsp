import("stdfaust.lib");
declare name "Effect";

// ---------- Spectral shaping ----------
hpF     = hslider("HPFreq",        20,   20,   400,  1);
lsF     = hslider("LowShelfFreq", 60,   60,   600,  1);
lsG     = hslider("LowShelfGain",  -16,  -16,     6,  0.1);

lmF     = hslider("LowMidFreq",   300,  300,  1200,  5);
lmG     = hslider("LowMidGain",    -2,  -10,     6,  0.1);
lmB     = hslider("LowMidBW",     730.78,  150,  2500, 10);

pkF     = hslider("MidPeakFreq",  423.8,  250,  3500,  1);
pkG     = hslider("MidPeakGain",    3.5426,   -8,    12,  0.1);
pkB     = hslider("MidPeakBW",   2527.8,  300,  3000, 10);

hsF     = hslider("AirShelfFreq",6737.5, 2500, 12000,  10);
hsG     = hslider("AirShelfGain", -10.496,  -48,     4,  0.1);
lpF     = hslider("LPFreq",      4110, 2500, 16000,  10);

// ---------- Stereo width (mid/side) ----------
width   = hslider("StereoWidth", 1.05, 0.3, 2.6, 0.01);

// ---------- Dynamics ----------
ratio   = hslider("CompRatio",    1.1, 1.1,   8.0, 0.01);
thresh  = hslider("CompThresh", -28.739,   -48,     0, 0.1);
att     = hslider("CompAttack", 0.055904, 0.001, 0.2, 0.001);
rel     = hslider("CompRelease",0.3152, 0.02,  1.2, 0.001);
makeup  = hslider("CompMakeup",   1.3, 0.3,   4.0, 0.01);

// ---------- Nonlinearity + output ----------
drive   = hslider("SatDrive",   2.4, 0.3, 2.4, 0.01);
outG    = hslider("OutGain",    1.5, 0.1, 4.0, 0.01);

// Mono filter chain applied identically to L and R (preserves stereo)
tone = fi.highpass(2, hpF)
     : fi.lowshelf(3, lsG, lsF)
     : fi.peak_eq(lmG, lmF, lmB)
     : fi.peak_eq(pkG, pkF, pkB)
     : fi.highshelf(3, hsG, hsF)
     : fi.lowpass(4, lpF);

// Mid/side widener (true stereo separation, no mono collapse)
widen(l, r) = ((l + r) * 0.5 + (l - r) * 0.5 * width),
              ((l + r) * 0.5 - (l - r) * 0.5 * width);
stereoWiden = widen : _, _;

// Gentle tanh saturation per channel
sat(x) = ma.tanh(x * drive) / drive;
stereoSat = (_ : sat), (_ : sat);

process = tone, tone
        : stereoWiden
        : co.compressor_stereo(ratio, thresh, att, rel)
        : *(makeup), *(makeup)
        : stereoSat
        : *(outG), *(outG);

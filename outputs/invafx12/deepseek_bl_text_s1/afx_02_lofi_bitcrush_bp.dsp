import("stdfaust.lib");
declare name "Effect";

// ---- spectral shaping (huge LF cut, ~1 kHz boost, gentle HF rolloff + 10 kHz notch) ----
hp1F  = hslider("HP1 Cutoff Hz", 126.28, 20, 500, 1);
hp2F  = hslider("HP2 Cutoff Hz", 261.55, 60, 700, 1);
pk1G  = hslider("Peak 1k Gain dB", 6, -12, 14, 0.1);
pk1Q  = hslider("Peak 1k Q", 0.25, 0.25, 4.0, 0.05);
lpF   = hslider("Lowpass Cutoff Hz", 4000, 4000, 18000, 50);
ntG   = hslider("Notch Gain dB", -8.8, -40, 0, 0.1);
ntF   = hslider("Notch Freq Hz", 11604, 5000, 15000, 50);
ntQ   = hslider("Notch Q", 1.2759, 0.3, 6.0, 0.05);

// ---- stereo decorrelation (LR corr ~0, high stereo diff, no tail) ----
sWid  = hslider("Side Gain", 1.1, 0.2, 2.5, 0.02);
sDly  = hslider("Side Delay ms", 4.5598, 0.0, 12.0, 0.05);
apC   = hslider("Side Allpass Tune", -0.82169, -0.9, 0.9, 0.01);

// ---- dynamics (target: ~3 dB smooth downward compression, no added HF harmonics) ----
cRat  = hslider("Comp Ratio", 1.0334, 1.0, 8.0, 0.05);
cThr  = hslider("Comp Threshold dB", -30, -60, -6, 0.5);
cAtt  = hslider("Comp Attack ms", 188.68, 1.0, 250, 1.0);
cRel  = hslider("Comp Release ms", 98.993, 10, 1200, 5);
outG  = hslider("Output Gain dB", -7, -36, 3, 0.1);

eq = fi.highpass(4, hp1F)
     : fi.highpass(2, hp2F)
     : fi.peak_eq_cq(pk1G, 1000, pk1Q)
     : fi.lowpass(2, lpF)
     : fi.peak_eq_cq(ntG, ntF, ntQ);

sum2  = _,_ :> _;
diff2 = (_, *(-1)) :> _;

// bounded-radius allpass (fast decay -> no audible tail) + Haas delay on side
dchain = fi.allpassn(2, (apC, 0.0))
         : de.fdelay(1024, 1.0 + sDly * 0.001 * ma.SR)
         : *(sWid);

// L' = M + D(S), R' = M - D(S)  with M=(L+R)/2, S=(L-R)/2
widen = (_,_) <: ( (sum2 : *(0.5)), (diff2 : *(0.5) : dchain) )
        : (_,_) <: ( sum2, diff2 );

process = (eq, eq)
          : widen
          : co.compressor_stereo(cRat, cThr, cAtt * 0.001, cRel * 0.001)
          : *(g), *(g)
with { g = ba.db2linear(outG); };

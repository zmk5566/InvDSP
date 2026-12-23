import("stdfaust.lib");
declare name "Effect";

hp1f = hslider("HP Stage1 Freq [unit:Hz]", 119.32, 20, 700, 1);
hp2f = hslider("HP Stage2 Freq [unit:Hz]", 20, 20, 450, 1);
lpf  = hslider("LP Cutoff [unit:Hz]", 5913.3, 1000, 16000, 10);
pkf  = hslider("Peak Freq [unit:Hz]", 1600, 400, 5000, 10);
pkg  = hslider("Peak Gain [unit:dB]", 6.9728, -12, 12, 0.1);
pkbw = hslider("Peak Bandwidth [unit:Hz]", 919.31, 100, 4000, 10);
apc  = hslider("Side Allpass Coef", 0.8959, -0.95, 0.95, 0.01);
sdg  = hslider("Side Gain", 1.5979, 0.1, 4.0, 0.01);
mgn  = hslider("Mid Gain", 1.4581, 0.3, 1.5, 0.01);
drv  = hslider("Drive [unit:dB]", -6, -6, 12, 0.1);
outg = hslider("Output Gain [unit:dB]", -6.6981, -36, 6, 0.1);

dg = ba.db2linear(drv);
og = ba.db2linear(outg);

eq(x) = x
  : fi.highpass(2, hp1f)
  : fi.highpass(2, hp2f)
  : fi.lowpass(2, lpf)
  : fi.peak_eq(pkg, pkf, pkbw);

widen(L, R) = Lout, Rout with {
  m = 0.5 * (L + R) * mgn;
  s = 0.5 * (L - R) : fi.TF2(apc, 1.0, 0.0, apc, 0.0) : *(sdg);
  Lout = m + s;
  Rout = m - s;
};

sat(x) = ma.tanh(x * dg) / dg;

process = (eq, eq) : widen : (sat, sat) : (*(og), *(og));

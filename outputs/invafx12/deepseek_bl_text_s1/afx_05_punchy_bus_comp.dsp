import("stdfaust.lib");
declare name "Effect";

// ---------------- Tunable parameters ----------------
inG  = hslider("In Gain dB", -1.1, -24, 12, 0.1);
thr  = hslider("Comp Threshold dB", -32, -60, -6, 0.1);
rat  = hslider("Comp Ratio", 5.335, 1, 20, 0.05);
att  = hslider("Comp Attack sec", 0.010372, 0.0005, 0.08, 0.0005);
rel  = hslider("Comp Release sec", 0.01, 0.01, 1.2, 0.001);
mkp  = hslider("Comp Makeup dB", 10.08, -18, 18, 0.1);

lsDb = hslider("EQ Low Shelf dB", 0.36142, -12, 12, 0.05);
p1Db = hslider("EQ Peak500 dB", -0.68, -12, 12, 0.05);
p1Hz = hslider("EQ Peak500 Freq Hz", 928.23, 200, 1200, 1);
p2Db = hslider("EQ Cut800 dB", -0.70023, -12, 12, 0.05);
p2Hz = hslider("EQ Cut800 Freq Hz", 300, 300, 2500, 1);
hsDb = hslider("EQ High Shelf dB", -0.76, -12, 12, 0.05);

lfoR = hslider("LFO Rate Hz", 6.5703, 0.05, 8, 0.01);
lfoD = hslider("LFO AM Depth", 0.19165, 0, 0.95, 0.005);
outG = hslider("Out Gain dB", -9, -36, 12, 0.1);

// ---------------- Channel strip ----------------
eqP = fi.low_shelf(lsDb, 120)
    : fi.peak_eq(p1Db, p1Hz, 400)
    : fi.peak_eq(p2Db, p2Hz, 300)
    : fi.high_shelf(hsDb, 6000);

compC(x) = x * g
with {
    env  = abs(x) : an.amp_follower_ar(att, rel);
    envd = ba.linear2db(max(env, 1e-9));
    over = max(0.0, envd - thr);
    g    = ba.db2linear(mkp - over * (1.0 - 1.0 / rat));
};

lfo = os.osc(lfoR);
amG = 1.0 - 0.5 * lfoD + 0.5 * lfoD * lfo;

chan = *(ba.db2linear(inG)) : eqP : compC : *(amG) : *(ba.db2linear(outG));

process = chan, chan;

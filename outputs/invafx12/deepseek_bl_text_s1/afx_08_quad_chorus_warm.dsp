import("stdfaust.lib");
declare name "Effect";

// ---------------- EQ ----------------
lowG = hslider("LowShelf Gain dB", -4.9581, -8.0, 2.0, 0.05);
lowF = hslider("LowShelf Freq Hz", 47.2, 40.0, 300.0, 1.0);
tapG = hslider("Peak630 Gain dB", -0.14506, -4.0, 6.0, 0.05);
tapF = hslider("Peak630 Freq Hz", 770, 400.0, 900.0, 1.0);
tapB = hslider("Peak630 BW Hz", 250, 60.0, 700.0, 1.0);
midG = hslider("MidPeak Gain dB", -2.8, -6.0, 3.0, 0.05);
midF = hslider("MidPeak Freq Hz", 2256, 800.0, 2600.0, 1.0);
midB = hslider("MidPeak BW Hz", 531.78, 200.0, 2000.0, 1.0);
hfG  = hslider("HighShelf Gain dB", -5, -18.0, 4.0, 0.05);
hfF  = hslider("HighShelf Freq Hz", 3160, 2000.0, 8000.0, 10.0);
airG = hslider("AirShelf Gain dB", -4, -16.0, 4.0, 0.05);
airF = hslider("AirShelf Freq Hz", 10000, 6000.0, 15000.0, 10.0);

// ---------------- Dynamics ----------------
cRat = hslider("Comp Ratio", 2.06, 1.0, 8.0, 0.01);
cThr = hslider("Comp Threshold dB", -12, -40.0, 0.0, 0.1);
cAtt = hslider("Comp Attack s", 0.058023, 0.0005, 0.2, 0.0005);
cRel = hslider("Comp Release s", 0.3386, 0.01, 1.0, 0.001);

// ---------------- Stereo / Modulation / Gain ----------------
wSide = hslider("Stereo Side Gain", 1.1393, 0.2, 3.0, 0.01);
wMid  = hslider("Stereo Mid Gain", 1.032, 0.2, 1.5, 0.01);
lfoR  = hslider("AM LFO Rate Hz", 1.37, 0.05, 6.0, 0.001);
lfoD  = hslider("AM LFO Depth", 0.067506, 0.0, 1.0, 0.001);
outG  = hslider("Output Gain dB", -2.5, -12.0, 6.0, 0.05);

eq = fi.low_shelf(lowG, lowF)
   : fi.peak_eq(tapG, tapF, tapB)
   : fi.peak_eq(midG, midF, midB)
   : fi.high_shelf(hfG, hfF)
   : fi.high_shelf(airG, airF);

comp = co.compressor_mono(cRat, cThr, cAtt, cRel);

toMS(l, r)   = ((l + r) * 0.5, (l - r) * 0.5);
fromMS(m, s) = (m * wMid + s * wSide, m * wMid - s * wSide);

lfoSig = os.oscp(lfoR, 0.0);
amGain = 1.0 + lfoD * lfoSig;
applyAm(l, r) = (l * amGain, r * amGain);
applyOut(l, r) = (l * ba.db2linear(outG), r * ba.db2linear(outG));

process = eq, eq : comp, comp : toMS : fromMS : applyAm : applyOut;

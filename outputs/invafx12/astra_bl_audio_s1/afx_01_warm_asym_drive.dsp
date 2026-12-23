import("stdfaust.lib");
declare name "Effect";

hpFreq = hslider("01 Bass Cutoff Hz", 70.368, 25, 220, 0.1);
bodyGain = hslider("02 Body Gain dB", 4.7483, -8, 9, 0.01);
bodyFreq = hslider("03 Body Frequency Hz", 135.06, 100, 650, 1);
bodyQ = hslider("04 Body Resonance Q", 0.25, 0.25, 3, 0.01);
midGain = hslider("05 Presence Gain dB", 4.7615, -6, 10, 0.01);
midFreq = hslider("06 Presence Frequency Hz", 1429.9, 450, 3000, 1);
midQ = hslider("07 Presence Resonance Q", 0.38035, 0.3, 4, 0.01);
lpFreq = hslider("08 Treble Cutoff Hz", 5007.6, 2200, 12000, 1);

compThreshold = hslider("09 Compressor Threshold dB", -4.0941, -40, -2, 0.01);
compRatio = hslider("10 Compressor Ratio", 1, 1, 10, 0.01);
compAttack = hslider("11 Attack ms", 60, 0.1, 60, 0.1);
compRelease = hslider("12 Release ms", 28.282, 10, 500, 1);

driveGain = hslider("13 Saturation Drive dB", 10.572, -18, 18, 0.01);
satMix = hslider("14 Saturation Mix", 0.83995, 0, 1, 0.001);
sideGain = hslider("15 Stereo Side Gain dB", -0.41276, -3, 10, 0.01);
outGain = hslider("16 Output Gain dB", 2.5307, -12, 15, 0.01);

tone = fi.highpass(2, hpFreq)
     : fi.peak_eq(bodyGain, bodyFreq, bodyFreq/bodyQ)
     : fi.peak_eq(midGain, midFreq, midFreq/midQ);

compress = co.compressor_stereo(compRatio, compThreshold,
    compAttack*0.001, compRelease*0.001);

drive = ba.db2linear(driveGain);
saturate(x) = (1.0-satMix)*x + satMix*ma.tanh(drive*x)/drive;

darken = fi.lowpass(3, min(lpFreq, 0.45*ma.SR));

spread = 0.5*(ba.db2linear(sideGain)-1.0);
widen(l,r) = l + spread*(l-r), r + spread*(r-l);

output = *(ba.db2linear(outGain));

process = (tone, tone)
        : compress
        : (saturate, saturate)
        : (darken, darken)
        : widen
        : (output, output);

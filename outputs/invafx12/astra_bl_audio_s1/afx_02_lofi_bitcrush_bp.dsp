import("stdfaust.lib");
declare name "Effect";

hpFreq = hslider("01 Highpass Frequency Hz", 269, 90, 650, 0.1);
lpFreq = hslider("02 Lowpass Frequency Hz", 4808, 1800, 9000, 1);
hpPole = hslider("03 Low Cut Pole Hz", 137.77, 20, 600, 0.1);
lpPole = hslider("04 High Cut Pole Hz", 2500, 2500, 20000, 1);
bodyFreq = hslider("05 Body Frequency Hz", 791.14, 300, 1600, 1);
bodyGain = hslider("06 Body Gain dB", 3.4873, -6, 14, 0.01);
bodyQ = hslider("07 Body Q", 0.44903, 0.15, 3, 0.001);
focusFreq = hslider("08 Focus Frequency Hz", 2184.5, 800, 5500, 1);
focusGain = hslider("09 Focus Gain dB", 3.5, -8, 12, 0.01);
focusQ = hslider("10 Focus Q", 0.59071, 0.08, 3, 0.001);
threshold = hslider("11 Compressor Threshold dB", -21, -45, -4, 0.01);
ratio = hslider("12 Compressor Ratio", 1.18, 1, 3, 0.001);
attack = hslider("13 Compressor Attack ms", 34.917, 0.5, 100, 0.1);
release = hslider("14 Compressor Release ms", 24.83, 10, 450, 0.1);
width = hslider("15 Stereo Width", 1.04, 0.5, 2, 0.001);
level = hslider("16 Output Gain dB", -3.8, -16, 8, 0.01);

tone = fi.highpass(2, hpFreq)
     : fi.highpass(1, hpPole)
     : fi.peak_eq_cq(bodyGain, bodyFreq, bodyQ)
     : fi.peak_eq_cq(focusGain, focusFreq, focusQ)
     : fi.lowpass(2, lpFreq)
     : fi.lowpass(1, min(lpPole, 0.45*ma.SR));

compressor(x,y) = x*gain, y*gain
with {
    detector = max(abs(x), abs(y));
    env = detector : an.amp_follower_ar(attack*0.001, release*0.001);
    over = max(0, 20*log10(max(0.0000001, env))-threshold);
    gain = ba.db2linear((1.0/ratio-1.0)*over);
};

spread(x,y) = x+side, y-side
with {
    side = (x-y)*0.5*(width-1.0);
};

outgain = *(ba.db2linear(level));

process = tone, tone : compressor : spread : outgain, outgain;

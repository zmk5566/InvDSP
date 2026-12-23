import("stdfaust.lib");
declare name "Effect";

hpFreq = hslider("Highpass Frequency Hz", 114.81, 40, 450, 1);
lpFreq = hslider("Lowpass Frequency Hz", 5738.7, 1800, 14000, 10);
bodyFreq = hslider("Body Frequency Hz", 574.45, 120, 850, 1);
bodyGain = hslider("Body Gain dB", 0.73126, -12, 10, 0.1);
bodyQ = hslider("Body Q", 2.7765, 0.25, 5, 0.01);
presenceFreq = hslider("Presence Frequency Hz", 1611.9, 650, 3800, 1);
presenceGain = hslider("Presence Gain dB", 10.798, -6, 16, 0.1);
presenceQ = hslider("Presence Q", 4.1505, 0.3, 6, 0.01);
trebleFreq = hslider("Treble Frequency Hz", 10984, 2200, 12000, 10);
trebleGain = hslider("Treble Gain dB", 0.97755, -12, 8, 0.1);
trebleQ = hslider("Treble Q", 0.68931, 0.25, 4, 0.01);

width = hslider("Stereo Width", 1.14, 0.5, 3.5, 0.01);
sideCut = hslider("Side Highpass Hz", 65.094, 20, 600, 1);
outGain = hslider("Output Gain dB", -4.3443, -24, 8, 0.1);

safeFreq(f) = min(f, 0.45 * ma.SR);

tone = fi.highpass(2, safeFreq(hpFreq))
     : fi.peak_eq_cq(bodyGain, safeFreq(bodyFreq), bodyQ)
     : fi.peak_eq_cq(presenceGain, safeFreq(presenceFreq), presenceQ)
     : fi.peak_eq_cq(trebleGain, safeFreq(trebleFreq), trebleQ)
     : fi.lowpass(2, safeFreq(lpFreq));

widen(left, right) = left + delta, right - delta
with {
    difference = (left - right) * 0.5;
    delta = difference : fi.highpass(2, safeFreq(sideCut))
                       : *(width - 1.0);
};

level = *(ba.db2linear(outGain));

process = (tone, tone) : widen : (level, level);

import("stdfaust.lib");
declare name "Effect";

lowCut = hslider("Bass Cutoff Hz", 65.224, 25, 280, 1);
midFreq = hslider("Presence Frequency Hz", 679, 350, 3000, 5);
midGain = hslider("Presence Gain dB", 1.8112, -6, 10, 0.1);
midQ = hslider("Presence Q", 0.25, 0.25, 4, 0.01);
highCut = hslider("Treble Cutoff Hz", 3899.1, 1800, 11000, 10);
drive = ba.db2linear(hslider("Saturation Drive dB", 11.713, -12, 20, 0.1));
satMix = hslider("Saturation Mix", 0.8976, 0, 1, 0.01);
threshold = hslider("Compressor Threshold dB", -15, -40, 0, 0.1);
ratio = hslider("Compressor Ratio", 3.1214, 1, 12, 0.05);
attack = hslider("Attack ms", 62.032, 0.2, 80, 0.1);
release = hslider("Release ms", 26.604, 10, 500, 1);
width = hslider("Stereo Width", 1.2115, 0.5, 2.8, 0.01);
outGain = ba.db2linear(hslider("Output Gain dB", 4.9787, -12, 18, 0.1));

tone = fi.highpass(2,lowCut) : fi.peak_eq_cq(midGain,midFreq,midQ);
saturate(x) = x*(1-satMix) + satMix*ma.tanh(drive*x)/drive;
channel = tone : saturate : fi.lowpass(3,highCut);

atkCoef = exp(0.0 - 1000.0/(ma.SR*attack));
relCoef = exp(0.0 - 1000.0/(ma.SR*release));
follow(prev,x) = prev*k + x*(1-k)
with {
    k = select2(x>prev,relCoef,atkCoef);
};
detector = follow ~ _;
gainControl(x) = ba.db2linear((1.0/ratio-1.0)*max(0,level-threshold))
with {
    level = 20*log10(max(0.000001,x));
};

stereo(l,r) = (l+side)*g, (r-side)*g
with {
    side = 0.5*(width-1)*(l-r);
    peak = max(abs(l),abs(r));
    g = outGain*(peak : detector : gainControl);
};

process = channel,channel : stereo;

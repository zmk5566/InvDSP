import("stdfaust.lib");
declare name "Effect";

gain = hslider("Output Gain dB", -2.25, -10, 6, 0.01);
width = hslider("Stereo Width", 1.1798, 0.85, 2.2, 0.001);
balance = hslider("Channel Balance dB", 1.09, -4, 4, 0.01);

hpFreq = hslider("Highpass Frequency Hz", 28.778, 12, 120, 0.1);
lpFreq = hslider("Lowpass Frequency Hz", 5706, 1200, 11000, 1);
slope = hslider("Additional Lowpass Pole", 0.30516, 0, 0.85, 0.001);
midGain = hslider("Midrange Gain dB", -1.1494, -4, 4, 0.01);
midFreq = hslider("Midrange Frequency Hz", 302, 250, 1600, 1);

rate = hslider("Tremolo Rate Hz", 1.362, 1.1, 1.65, 0.001);
depth = hslider("Tremolo Depth", 0.2227, 0.08, 0.65, 0.001);
phase = hslider("Tremolo Phase Cycles", -0.12, -0.5, 0.5, 0.001);
spread = hslider("Stereo Phase Offset", -0.0475, -0.35, 0.35, 0.001);

expand = hslider("Envelope Expansion", 0.066746, 0, 0.3, 0.001);
threshold = hslider("Peak Ceiling dB", -5.2519, -15, 2, 0.01);
delayMs = hslider("Stereo Microdelay ms", 0.45105, 0, 3, 0.001);
delayMix = hslider("Stereo Microdelay Blend", 0.11513, 0, 0.65, 0.001);

cycle = os.phasor(1,rate);
trem(offset) = 1 + depth*sin(2*ma.PI*(cycle+phase+offset));
ceiling = ba.db2linear(threshold);
outAmp = ba.db2linear(gain);

envelope(x) = x : an.amp_follower_ar(0.058,0.024);
dynamic(x) = x*pow(max(0.015,envelope(x)/0.16),expand);
softpeak(x) = x/pow(1+pow(abs(x)/ceiling,8),0.125);

widen(l,r) = l+0.5*(width-1)*(l-r),r+0.5*(width-1)*(r-l);
micro(x) = (1-delayMix)*x+delayMix*(x : de.fdelay(256,delayMs*0.001*ma.SR));

prefilter = fi.highpass(1,hpFreq) : fi.peak_eq(midGain,midFreq,midFreq/1.1);
extraPole(x) = (1-slope)*x+slope*(x : fi.lowpass(1,lpFreq));
tone = fi.lowpass(1,min(lpFreq,0.45*ma.SR)) : extraPole;
channel(offset,trim) = *(trem(offset)) : softpeak : tone : *(outAmp*ba.db2linear(trim));

process = prefilter,prefilter : dynamic,dynamic : widen
        : channel(0,0-0.5*balance),channel(spread,0.5*balance)
        : _,micro;

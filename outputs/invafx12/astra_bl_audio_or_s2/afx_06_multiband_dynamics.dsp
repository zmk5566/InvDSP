import("stdfaust.lib");
declare name "Effect";

lowFreq = hslider("Low Shelf Frequency", 260, 45, 1200, 1);
lowGain = hslider("Low Shelf Gain dB", -7, -24, 6, 0.1);
highFreq = hslider("High Shelf Frequency", 3632.9, 600, 14000, 1);
highGain = hslider("High Shelf Gain dB", 5.304, -6, 18, 0.1);
cutFreq = hslider("Highpass Frequency", 22.657, 10, 300, 1);

threshold = hslider("Compression Threshold dB", -32, -60, -6, 0.1);
ratio = hslider("Compression Ratio", 3.5, 1, 20, 0.01);
attackMs = hslider("Attack ms", 100, 0.1, 100, 0.1);
releaseMs = hslider("Release ms", 63.24, 5, 600, 1);
linkAmt = hslider("Stereo Link", 1, 0, 1, 0.01);

rateHz = hslider("AM Rate Hz", 3.4986, 0.1, 5, 0.001);
depth = hslider("AM Depth", 0.11, 0, 0.95, 0.001);
phase = hslider("AM Phase Cycles", 0.565, 0, 1, 0.001);
width = hslider("Stereo Width", 1.2629, 0.5, 2.5, 0.01);
drive = hslider("Saturation Drive", 4.835, 0.01, 8, 0.01);
outputGain = hslider("Output Gain dB", -2, -30, 18, 0.1);

tone = fi.highpass(2, cutFreq)
    : fi.low_shelf1(lowGain, lowFreq)
    : fi.high_shelf1(highGain, highFreq);

follower = an.amp_follower_ar(attackMs*0.001, releaseMs*0.001);
gainComp(v) = ba.db2linear((1.0/ratio - 1.0)
    * max(0.0, ba.linear2db(max(0.000001, v)) - threshold));

compressor(x,y) = x*gainComp(detL), y*gainComp(detR)
with {
    envL = follower(x);
    envR = follower(y);
    shared = max(envL, envR);
    detL = envL + linkAmt*(shared-envL);
    detR = envR + linkAmt*(shared-envR);
};

widen(x,y) = x + side, y - side
with { side = 0.5*(width-1.0)*(x-y); };

lfo = 1.0 + depth*sin(2.0*ma.PI*(os.phasor(1.0, rateHz) + phase));
finish(x) = ma.tanh(x*drive)/drive*lfo*ba.db2linear(outputGain);

process = tone, tone : compressor : widen : finish, finish;

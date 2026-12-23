import("stdfaust.lib");
declare name "Effect";

hpFreq = hslider("Direct Highpass Hz",184.65,100,260,0.1);
wetHP = hslider("Delay Highpass Hz",156.11,50,250,0.1);
bright = hslider("High Shelf Gain dB",3.8211,0,9,0.01);
shelfFreq = hslider("High Shelf Frequency Hz",3676.2,1800,10000,1);
directGain = hslider("Direct Gain dB",-5.7557,-10,-1,0.01);
echoGain = hslider("Echo Gain dB",-7.6687,-15,-2,0.01);
timeL = hslider("Echo Left ms",164.97,135,195,0.01);
timeR = hslider("Echo Right ms",244.07,210,290,0.01);
firstReturn = hslider("First Feedback Gain",0.12241,0.04,0.8,0.001);
decay = hslider("Late Echo Decay dB Per Second",40.116,15,75,0.01);
damping = hslider("Feedback Lowpass Hz",3681.2,1500,18000,1);
crossfeed = hslider("Delay Crossfeed",0.037277,0,0.65,0.001);
width = hslider("Stereo Side Gain",1.0099,0.6,1.4,0.001);
rate = hslider("Amplitude LFO Rate Hz",0.95541,0.2,6,0.001);
depth = hslider("Amplitude LFO Depth",0.057581,0,0.3,0.0001);
phase = hslider("Amplitude LFO Phase Cycles",-0.21752,-0.5,0.5,0.001);

samples(t) = t*ma.SR/1000.0;
tap(t) = de.fdelay(65536,samples(t));
loopGain(t) = ba.db2linear(0.0-decay*t*0.001);
lateEcho(t) = (+ : tap(t)) ~ (fi.lowpass(1,damping) : *(loopGain(t)));
echoTrain(t,x) = first + firstReturn*lateEcho(t,fi.lowpass(1,damping,first))
with {
    first = tap(t,x);
};

trem = 1.0 + depth*sin(2.0*ma.PI*(os.phasor(1,rate)+phase));
tone = fi.high_shelf(bright,shelfFreq);
directPath = fi.highpass(2,hpFreq) : *(ba.db2linear(directGain));
wetPath(t) = fi.highpass(2,wetHP) : echoTrain(t) : *(ba.db2linear(echoGain));

stereoDelay(l,r) =
    directPath(l) + wetPath(timeL,l+crossfeed*(r-l)),
    directPath(r) + wetPath(timeR,r+crossfeed*(l-r));

spread(l,r) = l+(width-1.0)*0.5*(l-r),
              r+(width-1.0)*0.5*(r-l);

process = (tone,tone)
        : stereoDelay
        : spread
        : (*(trem),*(trem));

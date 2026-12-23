import("stdfaust.lib");
declare name "Effect";

bassFreq = hslider("01 Bass Shelf Frequency Hz",118.94,40,400,1);
bassGain = hslider("02 Bass Shelf Gain dB",3.64,-9,5,0.05);
bodyFreq = hslider("03 Body Peak Frequency Hz",1180.2,180,2200,1);
bodyGain = hslider("04 Body Peak Gain dB",1.73,-5,6,0.05);
trebleFreq = hslider("05 Treble Shelf Frequency Hz",5060,1600,12000,1);
trebleGain = hslider("06 Treble Shelf Gain dB",-5.7,-18,2,0.05);
delayMs = hslider("07 Stereo Microdelay Ms",16.631,0.05,18,0.01);
delayMix = hslider("08 Stereo Microdelay Mix",0.101,0,0.85,0.001);
width = hslider("09 Direct Stereo Width",1.036,0.65,2.2,0.005);
rate = hslider("10 Modulation Rate Hz",0.936,0.4,3.5,0.001);
depth = hslider("11 Amplitude Modulation Depth",0.112,0,0.85,0.001);
phase = hslider("12 Modulation Phase Cycles",0.56,-1,1,0.001);
sweep = hslider("13 Delay Modulation Depth Ms",0.69,0,3,0.005);
expansion = hslider("14 Envelope Expansion",0.09,-0.15,0.35,0.001);
peakLimit = hslider("15 Soft Peak Ceiling dB",-7.8,-16,2,0.05);
level = hslider("16 Output Gain dB",-3.1,-14,6,0.01);

angle = 2.0*ma.PI*(os.phasor(1,rate)+phase);
amGain = (1.0+depth*sin(angle))/sqrt(1.0+0.5*depth*depth);
tap(p) = de.fdelay(2048,max(1.0,0.001*ma.SR*(delayMs+sweep*cos(angle+p))));
spatial(l,r) = a+delta,b-delta
with {
    a = (1.0-delayMix)*l+delayMix*(l:tap(0.0));
    b = (1.0-delayMix)*r+delayMix*(r:tap(ma.PI));
    delta = 0.5*(width-1.0)*(a-b);
};

tone = fi.lowshelf(1,bassGain,bassFreq)
    : fi.peak_eq(bodyGain,bodyFreq,bodyFreq/0.76)
    : fi.high_shelf(trebleGain,trebleFreq)
    : fi.lowpass(2,15500);

linked(l,r) = l*g,r*g
with {
    power = (0.5*(l*l+r*r)):si.smooth(exp(-1.0/(0.024*ma.SR)));
    envGain = pow(max(0.0025,power/0.0256),0.5*expansion);
    gain = envGain*amGain*ba.db2linear(level);
    ratio = max(abs(l),abs(r))*gain/ba.db2linear(peakLimit);
    g = gain/pow(1.0+pow(ratio,6.0),1.0/6.0);
};

process = spatial : linked : tone,tone;

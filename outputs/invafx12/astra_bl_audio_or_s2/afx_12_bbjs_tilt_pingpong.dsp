import("stdfaust.lib");
declare name "Effect";

cutoff = hslider("Highpass Frequency",182.2,90,280,0.1);
bright = hslider("High Shelf Gain",3.8,-1,8,0.01);
shelfHz = hslider("High Shelf Frequency",3800,1600,8500,5);
direct = hslider("Direct Level",0.517,0.3,0.85,0.001);
echoLevel = hslider("Echo Level",0.44,0.15,0.75,0.001);
timeL = hslider("Left Delay ms",164,145,195,0.001);
timeR = hslider("Right Delay ms",244.8,220,275,0.001);
regenL = hslider("Left Feedback",0.1326,0.12,0.75,0.001);
regenR = hslider("Right Feedback",0.12,0.12,0.72,0.001);
damping = hslider("Feedback Lowpass",11880,6000,22500,10);
balance = hslider("Echo Stereo Balance",0.0225,-0.35,0.35,0.001);
echoBass = hslider("Echo Bass Cut",140,45,260,0.5);
rate = hslider("AM Rate Hz",1.78,1.5,3.5,0.001);
depth = hslider("AM Depth",0.037,0,0.3,0.001);
phase = hslider("AM Phase Cycles",2.6822e-9,-1,1,0.001);
spread = hslider("Stereo AM Offset",0.1,-0.5,0.5,0.001);

tone = fi.high_shelf(bright,shelfHz);
dryPath = fi.highpass(2,cutoff) : *(direct);
echoFilter = fi.highpass(2,echoBass);
samples(t) = t*ma.SR*0.001;
repeatLine(t,g) = (+ : de.fdelay(32768,samples(t)))
                  ~ (fi.lowpass(1,damping) : *(g));
wave(p) = sin(2.0*ma.PI*(os.phasor(1,rate)+phase+p));
amplitude(p) = 1.0+depth*wave(p);

channel(t,g,b,p) = tone :
    (_ <: dryPath,
          (echoFilter : repeatLine(t,g) : *(echoLevel*b))
       :> _) : *(amplitude(p));

process = channel(timeL,regenL,1.0-balance,0),
          channel(timeR,regenR,1.0+balance,spread);

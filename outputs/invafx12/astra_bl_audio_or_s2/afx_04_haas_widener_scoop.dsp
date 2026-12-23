import("stdfaust.lib");
declare name "Effect";

outGain = hslider("Output Gain dB",-2.3151,-14,8,0.01);
bassGain = hslider("Bass Shelf dB",-8.375,-22,3,0.05);
bassFreq = hslider("Bass Shelf Hz",66.55,35,500,0.5);
bodyGain = hslider("Body Peak dB",-8.1,-18,6,0.05);
bodyFreq = hslider("Body Peak Hz",571.84,200,1100,1);
bodyQ = hslider("Body Peak Q",0.39337,0.15,4,0.01);
focusGain = hslider("Upper Mid Peak dB",-3.3617,-14,8,0.05);
focusFreq = hslider("Upper Mid Peak Hz",1781.6,850,3500,1);
focusQ = hslider("Upper Mid Peak Q",1.6626,0.3,6,0.01);
airGain = hslider("Treble Shelf dB",3.2,-8,12,0.05);
airFreq = hslider("Treble Shelf Hz",1035.8,800,9000,1);

offsetMs = hslider("Right Delay ms",2.9427,0,5,0.001);
crossAmt = hslider("Stereo Crossfeed",0.026628,-0.5,0.5,0.001);
lfoRate = hslider("Spatial LFO Rate Hz",2.103,1.8,2.9,0.001);
lfoDepth = hslider("Spatial LFO Depth ms",0,0,0.5,0.001);
lfoPhase = hslider("Spatial LFO Phase",0.67,0,1,0.001);

phaseAcc = (+(lfoRate/ma.SR) : ma.frac) ~ _;
wave = sin(2.0*ma.PI*(phaseAcc+lfoPhase));
delaySamples = max(0.0,offsetMs+lfoDepth*wave)*ma.SR*0.001;

tone = fi.lowshelf(1,bassGain,bassFreq)
     : fi.peak_eq_cq(bodyGain,bodyFreq,bodyQ)
     : fi.peak_eq_cq(focusGain,focusFreq,focusQ)
     : fi.highshelf(1,airGain,airFreq)
     : *(ba.db2linear(outGain));

matrix(x,y) = (x+crossAmt*y),(y+crossAmt*x);
rightStage = de.fdelay(1024,delaySamples) : *(-1.0);

process = (tone,tone) : matrix : (_,rightStage);

import("stdfaust.lib");
declare name "Effect";

cutoff = hslider("Filter Cutoff Hz",1288.6,650,3500,1);
resq = hslider("Filter Resonance Q",1.4378,0.6,6,0.001);
envamt = hslider("Envelope Filter Octaves",0.057672,-1.2,1.2,0.001);
zeroFreq = hslider("Treble Recovery Zero Hz",1302.4,800,16000,1);
basscut = hslider("Bass Roll Off Hz",18.289,10,180,1);
attack = hslider("Compressor Attack ms",27.715,0.5,100,0.01);
release = hslider("Compressor Release ms",60.467,5,250,0.01);
threshold = hslider("Compressor Threshold dB",-22.149,-48,-6,0.01);
ratio = hslider("Compressor Ratio",8.77,1.1,16,0.01);
drive = hslider("Saturation Drive dB",14.446,0,24,0.01);
rate = hslider("LFO Rate Hz",1.2108,0.3,3,0.001);
phase = hslider("LFO Phase Cycles",0.098005,-0.5,0.5,0.001);
amdepth = hslider("Amplitude Modulation Depth",0.065905,0,0.6,0.001);
spread = hslider("Stereo LFO Offset",-0.015137,-0.5,0.5,0.001);
width = hslider("Stereo Width",1.1394,0.7,1.8,0.001);
output = hslider("Output Gain dB",5.3526,-12,24,0.01);

cycle = (+(rate/ma.SR) : ma.frac) ~ _;
lfo(offset) = sin(2.0*ma.PI*(cycle+phase+offset));
satgain = ba.db2linear(drive);
recover(x) = x + (x-x')*ma.SR/(2.0*ma.PI*zeroFreq);

channel(offset,x) = result
with {
    envelope = abs(x) : an.amp_follower_ar(attack*0.001,release*0.001);
    level = ba.linear2db(max(0.000001,envelope));
    reduction = max(0.0,level-threshold)*(1.0-1.0/ratio);
    compressed = x*ba.db2linear(0.0-reduction);
    shaped = ma.tanh(compressed*satgain)/satgain;
    tracking = min(1.0,envelope*4.0);
    freq = min(0.42*ma.SR,max(80.0,cutoff*pow(2.0,envamt*tracking)));
    filtered = shaped : fi.highpass(1,basscut) : fi.resonlp(freq,resq,1.0);
    bright = filtered : recover;
    result = bright*(1.0+amdepth*lfo(offset))*ba.db2linear(output);
};

widen(left,right) = left+delta,right-delta
with {
    delta = (left-right)*0.5*(width-1.0);
};

process = channel(0.0),channel(spread) : widen;

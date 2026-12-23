import("stdfaust.lib");
declare name "Effect";

hpFreq = hslider("Highpass Frequency Hz",371.25,180,650,0.5);
hpSecond = hslider("Low Cut Secondary Hz",66.741,15,250,0.5);
lpFreq = hslider("Lowpass Frequency Hz",3463,1600,7000,1);
lpSecond = hslider("High Cut Secondary Hz",2450,900,6500,1);
midFreq = hslider("Presence Frequency Hz",2655.2,700,4500,1);
midGain = hslider("Presence Gain dB",1.3162,-5,9,0.05);
midQ = hslider("Presence Q",0.25509,0.15,3,0.001);

ratio = hslider("Compression Ratio",1.4547,1,4,0.001);
threshold = hslider("Compression Threshold dB",-21.593,-42,-8,0.05);
attack = hslider("Attack ms",53.364,2,180,0.1)*0.001;
release = hslider("Release ms",28.152,5,250,0.1)*0.001;

drive = hslider("Saturation Drive dB",20.485,0,36,0.05) : ba.db2linear;
satMix = hslider("Saturation Mix",0.19,0,0.65,0.001);
delayMs = hslider("Stereo Offset ms",0.0024852,0,1.8,0.0005);
crossAmt = hslider("Stereo Crossfeed",-0.025,-0.35,0.35,0.001);
outGain = hslider("Output Level dB",1.1521,-8,12,0.01) : ba.db2linear;

lowCut = fi.highpass(2,hpFreq) : fi.highpass(1,hpSecond);
presence = fi.peak_eq(midGain,midFreq,midFreq/midQ);
highCut = fi.lowpass(2,lpFreq) : fi.lowpass(1,lpSecond);
compress = co.compressor_mono(ratio,threshold,attack,release);

saturate(x) = x + satMix*(ma.tanh(drive*x)/drive-x);
channel = compress : lowCut : presence : highCut : saturate;

offset = de.fdelay(128,delayMs*ma.SR/1000);
spread(x,y) = x+crossAmt*y, y+crossAmt*x;

process = channel,channel : _,offset : spread : *(outGain),*(outGain);

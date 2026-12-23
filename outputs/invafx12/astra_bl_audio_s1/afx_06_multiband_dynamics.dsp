import("stdfaust.lib");
declare name "Effect";

lowGain = hslider("Low Shelf Gain dB",-6.3162,-24,6,0.1);
lowFreq = hslider("Low Shelf Frequency Hz",236.69,40,1200,1);
highGain = hslider("High Shelf Gain dB",4.1825,-6,18,0.1);
highFreq = hslider("High Shelf Frequency Hz",2518.6,800,12000,1);
threshold = hslider("Compressor Threshold dB",-31.082,-60,0,0.1);
ratio = hslider("Compressor Ratio",3.2197,1,20,0.05);
attack = hslider("Compressor Attack ms",80.35,0.1,100,0.1);
release = hslider("Compressor Release ms",8.9233,5,800,1);
drive = hslider("Saturation Drive dB",14.277,-18,24,0.1);
satMix = hslider("Saturation Mix",0.60198,0,1,0.01);
rate = hslider("Amplitude LFO Rate Hz",1.4676,0.1,8,0.01);
depth = hslider("Amplitude LFO Depth",0.052717,0,1,0.001);
phase = hslider("Amplitude LFO Phase Cycles",0.048769,0,1,0.001);
width = hslider("Stereo Width",1.234,0.5,2.5,0.01);
outputGain = hslider("Output Gain dB",-1.6423,-30,18,0.1);

tone = fi.low_shelf(lowGain,lowFreq) : fi.high_shelf(highGain,highFreq);
driveLin = ba.db2linear(drive);
saturate(x) = x + satMix*(ma.tanh(x*driveLin)/driveLin-x);
oscPhase = os.phasor(1.0,rate) + phase;
tremolo = 1.0-depth*0.5*(1.0-sin(2.0*ma.PI*oscPhase));
outLevel = ba.db2linear(outputGain)*tremolo;

stereoFx(left,right) = (saturate(a)*outLevel,saturate(b)*outLevel)
with {
    detector = max(abs(left),abs(right))
        : an.amp_follower_ar(max(1.0/ma.SR,attack*0.001),release*0.001);
    levelDb = 20.0*log10(max(0.0000001,detector));
    reduction = max(0.0,levelDb-threshold)*(1.0-1.0/ratio);
    gainLin = ba.db2linear(0.0-reduction);
    xl = (left : tone)*gainLin;
    xr = (right : tone)*gainLin;
    sideAdjust = 0.5*(width-1.0)*(xl-xr);
    a = xl+sideAdjust;
    b = xr-sideAdjust;
};

process = stereoFx;

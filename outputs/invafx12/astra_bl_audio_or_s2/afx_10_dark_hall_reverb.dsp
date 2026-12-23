import("stdfaust.lib");
declare name "Effect";

hpFreq = hslider("Input Highpass Hz",52.475,30,165,0.5);
midFreq = hslider("Presence Frequency Hz",1893.2,650,2300,1);
midGain = hslider("Presence Gain dB",3.2853,0,9,0.05);
midQ = hslider("Presence Q",1.0136,0.3,1.8,0.01);
lpFreq = hslider("Treble Lowpass Hz",8023.2,4000,14000,10);
drive = hslider("Output Soft Knee",1.9773,0.1,2.5,0.01);

tapScale = hslider("Reflection Time Scale",0.962,0.85,1.15,0.001);
echoGain = hslider("Early Reflection Level",0.38,0.05,0.85,0.005);
diffusion = hslider("Reflection Diffusion",0.3156,0.05,0.78,0.005);
preDelay = hslider("Room Predelay ms",57,15,95,0.1);
decay = hslider("Room Decay Seconds",1.401,0.65,2,0.005);
damping = hslider("Room Damping Hz",15642,3000,19500,10);
roomGain = hslider("Diffuse Room Level",2.9046,0.5,5,0.01);
wetLP = hslider("Spatial Lowpass Hz",6198.2,1000,8500,10);
directGain = hslider("Direct Level",0.65075,0.3,1.25,0.005);
width = hslider("Spatial Width",0.42319,0.35,1.35,0.005);

tone = fi.highpass(2,hpFreq)
    : fi.peak_eq_cq(midGain,midFreq,midQ)
    : fi.lowpass(2,lpFreq);

tap(t) = de.fdelay(16384,t*tapScale*ma.SR*0.001);
cluster(a,b,c,d,x) = echoGain*(tap(a,x)+0.78*tap(b,x)
    +0.75*tap(c,x)+0.62*tap(d,x));

scatter(a,b) = fi.allpass_comb(1024,a,diffusion)
    : fi.allpass_comb(1024,b,0.83*diffusion);
early = cluster(56,124,162,246),cluster(48,106,146,194)
    : scatter(137,337),scatter(173,293);

roomTone = fi.highpass(2,79)
    : fi.peak_eq_cq(2.4,395,0.68)
    : fi.lowpass(1,wetLP);
room = re.zita_rev1_stereo(preDelay,310,damping,decay*0.98,decay,96000)
    : *(roomGain),*(roomGain);

spread(l,r) = l+k*(r-l),r+k*(l-r)
with { k = 0.5*(1-width); };
wet = roomTone,roomTone <: early,room :> _,_ : spread;
direct = *(directGain),*(directGain);
soft(x) = 1.08*x/pow(1.0+pow(abs(drive*x),4.0),0.25);

process = tone,tone <: direct,wet :> _,_ : soft,soft;

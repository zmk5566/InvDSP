import("stdfaust.lib");
declare name "Effect";

drive = hslider("01 Saturation Drive", 3.114, 0.1, 12.0, 0.01);
hpFreq = hslider("02 Bass Cut Hz", 15, 15, 350, 1);
lpFreq = hslider("03 Tone Cutoff Hz", 1596.2, 500, 6500, 1);
dampFreq = hslider("04 Echo Damping Hz", 1818.8, 180, 6000, 1);
timeL = hslider("05 Left Delay ms", 180, 35, 450, 0.1);
timeR = hslider("06 Right Delay ms", 290, 45, 550, 0.1);
feedback = hslider("07 Echo Feedback", 0.4585, 0.02, 0.92, 0.001);
earlyGain = hslider("08 Early Reflection Level", 0, 0, 1.2, 0.001);
earlyScale = hslider("09 Reflection Time Scale", 1, 0.4, 1.8, 0.001);
echoGain = hslider("10 Echo Level", 0.82, 0, 1.8, 0.001);
directGain = hslider("11 Direct Level", 1.02, 0, 1.5, 0.001);
rate = hslider("12 Tremolo Rate Hz", 4.6729, 0.1, 8, 0.001);
depth = hslider("13 Tremolo Depth", 0, 0, 0.85, 0.001);
phase = hslider("14 Tremolo Phase Cycles", 0, 0, 1, 0.001);
spread = hslider("15 Stereo Phase Offset", 0.32, 0, 1, 0.001);
outGain = hslider("16 Output Gain dB", -1, -18, 12, 0.01);

delayMs(t) = de.fdelay(65536, t * ma.SR / 1000.0);
saturate(x) = ma.tanh(drive*x) / drive;
tone = fi.highpass(2,hpFreq) : saturate : fi.lowpass(3,lpFreq);
damping = fi.lowpass(2,dampFreq);
echo(t) = (+ : delayMs(t)) ~ (damping : *(feedback));
early(a,b,c) = _ <: delayMs(a*earlyScale), delayMs(b*earlyScale),
                    delayMs(c*earlyScale) :> *(earlyGain*0.57735);
lfo(p) = 1.0 + depth*sin(2.0*ma.PI*(os.phasor(1.0,rate)+phase+p));
channel(t,a,b,c,p) = tone <: *(directGain),
    (early(a,b,c) : damping),
    (echo(t) : damping : *(echoGain))
    :> *(lfo(p)) : *(ba.db2linear(outGain));

process = channel(timeL,46,114,150,0),
          channel(timeR,94,250,322,spread);

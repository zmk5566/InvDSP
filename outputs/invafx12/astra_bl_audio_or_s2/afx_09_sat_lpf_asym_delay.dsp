import("stdfaust.lib");
declare name "Effect";

lowcut = hslider("Highpass Hz", 5.7296, 5, 180, 0.1);
highcut = hslider("Lowpass Hz", 1535.5, 650, 4500, 1);
drive = hslider("Saturation Drive", 3.142, 0.3, 10, 0.01);
outgain = hslider("Output Gain dB", 3.84, -12, 12, 0.01);

timeL = hslider("Left Delay ms", 180, 135, 225, 0.01);
timeR = hslider("Right Delay ms", 290, 230, 360, 0.01);
decay = hslider("Echo Decay dB Per Second", 19.965, 10, 55, 0.01);
damping = hslider("Feedback Damping Hz", 2138.4, 900, 20000, 1);
mix = hslider("Echo Wet Mix", 0.41, 0.05, 0.85, 0.001);
earlyL = hslider("Left Early Tap ms", 51.373, 15, 130, 0.01);
earlyR = hslider("Right Early Tap ms", 163.3, 30, 260, 0.01);
earlylevel = hslider("Early Reflection Level", 0.068338, 0, 1.6, 0.001);

rate = hslider("LFO Rate Hz", 1.37, 0.3, 4, 0.001);
depth = hslider("LFO Amplitude Depth", 0.036085, 0, 0.35, 0.001);
phase = hslider("LFO Phase Cycles", 0.13658, 0, 1, 0.001);
spread = hslider("Stereo LFO Offset", 0.31138, 0, 1, 0.001);

samples(t) = t*0.001*ma.SR;
tap(t) = de.fdelay(65536,samples(t));
regen(t) = ba.db2linear(0.0-decay*t*0.001);
echo(t) = (+ : tap(t)) ~ (fi.lowpass(1,damping) : *(regen(t)));
sat(x) = ma.tanh(drive*x)/drive;
tone = fi.highpass(2,lowcut) : sat : fi.lowpass(2,highcut);
wobble(p) = 1.0+depth*sin(2.0*ma.PI*(os.phasor(1,rate)+phase+p));

channel(t,e,a,b,p,x) = ba.db2linear(outgain)*wobble(p)*y
with {
    source = tone(x);
    early = tap(e,source);
    cluster = 0.38*tap(a,source)+0.35*tap(b,source);
    repeats = echo(t,source);
    reflections = earlylevel*(early+cluster);
    wet = repeats+reflections;
    y = (1.0-mix)*source+mix*wet;
};

process = channel(timeL,earlyL,114,150,0), channel(timeR,earlyR,250,322,spread);

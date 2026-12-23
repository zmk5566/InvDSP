import("stdfaust.lib");
declare name "Effect";

hpFreq = hslider("Low Cut Hz", 75.833, 30, 300, 1);
midFreq = hslider("Presence Frequency Hz", 1035.9, 350, 2800, 5);
midGain = hslider("Presence Gain dB", 4.055, -3, 14, 0.1);
midBW = hslider("Presence Bandwidth Hz", 1868.4, 200, 4500, 10);
lpFreq = hslider("High Cut Hz", 7469.7, 1800, 16000, 10);
drive = hslider("Soft Saturation Drive", 1.494, 0.1, 5, 0.01);

timeL = hslider("Left Echo Time ms", 56, 15, 130, 0.1);
timeR = hslider("Right Echo Time ms", 82.711, 15, 130, 0.1);
feedback = hslider("Echo Feedback", 0.21287, 0, 0.85, 0.005);
echoTone = hslider("Echo Damping Hz", 12000, 500, 12000, 10);
echoMix = hslider("Echo Level", 0.6025, 0, 1.5, 0.005);
roomSize = hslider("Room Feedback", 0.8536, 0.4, 0.96, 0.005);
roomDamp = hslider("Room Damping", 0.20364, 0.05, 0.95, 0.005);
roomMix = hslider("Room Level", 0.24566, 0, 0.8, 0.005);
direct = hslider("Direct Level", 1.0139, 0, 1.5, 0.005);
outGain = hslider("Output Gain dB", -2, -18, 12, 0.1);

tone = fi.highpass(2,hpFreq)
     : fi.peak_eq(midGain,midFreq,midBW)
     : fi.lowpass(2,lpFreq);
sat(x) = ma.tanh(x*drive)/drive;
echo(t) = (+ : de.fdelay(16384,t*0.001*ma.SR))
          ~ (fi.lowpass(1,echoTone) : *(feedback));
room(spread) = re.mono_freeverb(roomSize,0.5,roomDamp,spread);
channel(t,spread) = tone : sat
    <: *(direct),
       (echo(t) : *(echoMix)),
       (room(spread) : *(roomMix))
    :> *(ba.db2linear(outGain));

process = channel(timeL,0),channel(timeR,37);

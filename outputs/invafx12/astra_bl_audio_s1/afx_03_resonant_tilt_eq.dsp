import("stdfaust.lib");
declare name "Effect";

hpFreq = hslider("01 Highpass Frequency Hz",111.17,35,400,1);
lpFreq = hslider("02 Lowpass Frequency Hz",5690,2200,15000,10);
lowFreq = hslider("03 Low Mid Frequency Hz",555.06,100,650,1);
lowGain = hslider("04 Low Mid Gain dB",0.093858,-12,9,0.1);
lowQ = hslider("05 Low Mid Q",2.6801,0.25,4,0.01);
peakFreq = hslider("06 Presence Frequency Hz",1600,700,3500,1);
peakGain = hslider("07 Presence Gain dB",8.0574,-6,15,0.1);
peakQ = hslider("08 Presence Q",2.1306,0.25,6,0.01);
upperFreq = hslider("09 Upper Mid Frequency Hz",8595.9,1800,9000,5);
upperGain = hslider("10 Upper Mid Gain dB",-2.6585,-12,9,0.1);
upperQ = hslider("11 Upper Mid Q",0.54655,0.25,5,0.01);
width = hslider("12 Stereo Width",1.3146,0.5,3.5,0.01);
spreadMs = hslider("13 Stereo Offset ms",0,0,4,0.001);
spreadMix = hslider("14 Stereo Offset Mix",0.31761,0,1,0.001);
outGain = hslider("15 Output Gain dB",-4.0965,-20,6,0.1);

tone = fi.highpass(2,hpFreq)
     : fi.peak_eq_cq(lowGain,lowFreq,lowQ)
     : fi.peak_eq_cq(peakGain,peakFreq,peakQ)
     : fi.peak_eq_cq(upperGain,upperFreq,upperQ)
     : fi.lowpass(2,lpFreq);

widen(l,r) = (l + sideTerm, r - sideTerm)
with {
    sideTerm = 0.5*(width-1.0)*(l-r);
};

offset(x) = (1.0-spreadMix)*x
          + spreadMix*de.fdelay(1024,spreadMs*0.001*ma.SR,x);

level = *(ba.db2linear(outGain));

process = (tone,tone) : widen : (_,offset) : (level,level);

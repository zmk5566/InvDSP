import("stdfaust.lib");
declare name "Effect";

ms = ma.SR * 0.001;          // ms -> samples
NMAX = 38400;                // 0.8 s max delay tap

// ---------- spectral shaping of the dry path ----------
hpF   = hslider("HPFreqHz", 103.86, 25, 500, 1);
lowG  = hslider("LowShelfGainDb", -14.306, -40, 6, 0.1);
hiG   = hslider("HighShelfGainDb", -2.0821, -12, 14, 0.1);

// ---------- stereo widening ----------
wAmt  = hslider("StereoWidth", 1.2, 0.5, 6, 0.01);

// ---------- very mild saturation (dynamics + lite harmonics) ----------
satDrive = hslider("SatDrive", 0.6, 0.6, 4, 0.01);

// ---------- slow amplitude modulation ----------
tremR = hslider("TremRateHz", 1.3239, 0.2, 10, 0.01);
tremD = hslider("TremDepth", 0.048635, 0, 0.6, 0.005);

// ---------- echo / tail network ----------
echoHP  = hslider("EchoLowCutHz", 193.55, 20, 400, 1);
echoHiG = hslider("EchoPresenceDb", 4.4689, -9, 14, 0.1);
t1L     = hslider("Tap1Lms", 173, 15, 220, 0.5);
t2L     = hslider("Tap2Lms", 168, 60, 450, 0.5);
t1R     = hslider("Tap1Rms", 141.02, 15, 220, 0.5);
t2R     = hslider("Tap2Rms", 237.2, 60, 450, 0.5);
tG1     = hslider("TapGain1", 0.068942, 0, 2, 0.005);
tG2     = hslider("TapGain2", 0.7438, 0, 2, 0.005);
fbD     = hslider("FbDelayMs", 113.57, 12, 260, 0.5);
fbG     = hslider("EchoFeedback", 0.10404, 0, 0.9, 0.005);
damp    = hslider("EchoDampHz", 2635.8, 800, 18000, 10);
mixL    = hslider("EchoMixL", 0.91497, 0, 2, 0.005);
mixR    = hslider("EchoMixR", 0.95, 0, 2, 0.005);
dryG    = hslider("DryGain", 0.09, 0, 1.5, 0.005);
outG    = hslider("OutputGainDb", -6, -30, 6, 0.1);

// ---------- blocks ----------
eq1 = fi.highpass(2, hpF) : fi.low_shelf(lowG, 150) : fi.high_shelf(hiG, 6000);

widen = _,_ <: ( ((_ + _) : *(0.5)) , (((_ - _) : *(0.5)) : *(wAmt)) )
            <: ( (_ + _) , (_ - _) );

sat1 = _ <: ( *(satDrive) : ma.tanh : *(1.0 / satDrive) );
sat  = sat1, sat1;

am1  = *(1.0 + tremD * os.osc(tremR));
am   = am1, am1;

echoIn = fi.highpass(1, echoHP) : fi.high_shelf(echoHiG, 2500);

// two feedforward taps + short damped feedback chain, mono
tapPart(d1, d2) = _ <: ( (de.fdelay(NMAX, d1) : *(tG1)) ,
                         (de.fdelay(NMAX, d2) : *(tG2)) ) : +;

fbPart = + ~ ( de.fdelay(NMAX, fbD * ms) : fi.lowpass(1, damp) : *(fbG) );

echNet(d1, d2) = _ <: ( tapPart(d1, d2) , fbPart ) : +;

dryPart = eq1 : *(dryG);

chL = _ <: ( dryPart , ( echoIn : echNet(t1L * ms, t2L * ms) : *(mixL) ) ) : +;
chR = _ <: ( dryPart , ( echoIn : echNet(t1R * ms, t2R * ms) : *(mixR) ) ) : +;

outSt = *(ba.db2linear(outG)), *(ba.db2linear(outG));

process = widen : sat : am : (chL, chR) : outSt;

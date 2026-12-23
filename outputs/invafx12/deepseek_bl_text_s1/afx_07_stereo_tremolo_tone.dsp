import("stdfaust.lib");
declare name "Effect";

// ---- Macro controls ----
gOut    = hslider("Out Gain dB", -3.3, -12.0, 3.0, 0.05) : ba.db2linear;

// ---- Tonal shaping (steep HF roll-off + gentle low-mid cuts) ----
lowShG  = hslider("LowShelf Gain dB", 2.3993, -6.0, 6.0, 0.05);
lowShF  = hslider("LowShelf Freq Hz", 40, 40.0, 220.0, 1.0);
midCutG = hslider("LowMid Cut dB", -0.06, -8.0, 3.0, 0.05);
midCutF = hslider("LowMid Cut Freq Hz", 120, 120.0, 700.0, 1.0);
midCutB = hslider("LowMid Cut BW Hz", 106.52, 60.0, 800.0, 1.0);
presG   = hslider("Presence Cut dB", -2, -8.0, 3.0, 0.05);
presF   = hslider("Presence Cut Freq Hz", 4200, 1800.0, 9000.0, 10.0);
hiShG   = hslider("HighShelf Gain dB", -10.878, -24.0, 3.0, 0.05);
hiShF   = hslider("HighShelf Freq Hz", 5240, 3000.0, 12000.0, 10.0);
lpF     = hslider("Air Lowpass Hz", 6750, 3500.0, 16000.0, 10.0);

eq = fi.low_shelf(lowShG, lowShF)
   : fi.peak_eq(midCutG, midCutF, midCutB)
   : fi.peak_eq(presG, presF, 2200.0)
   : fi.high_shelf(hiShG, hiShF)
   : fi.lowpass(2, lpF);

// ---- Common amplitude modulation (3.7 Hz, shallow) ----
amRate  = hslider("AM Rate Hz", 3.71, 0.2, 12.0, 0.01);
amDepth = hslider("AM Depth", 0.1485, 0.0, 0.9, 0.005);
amMod   = 1.0 + amDepth * os.oscsin(amRate);

// ---- Stereo width + slow side-only decorrelation ----
width   = hslider("Stereo Width", 1.12, 0.3, 2.0, 0.01);
sdRate  = hslider("Side Mod Rate Hz", 0.31, 0.05, 2.0, 0.01);
sdDepth = hslider("Side Mod Depth", 0, 0.0, 0.8, 0.005);
sdMod   = 1.0 + sdDepth * os.oscsin(sdRate);

// ---- Mild saturation for the harmonic-shift residual ----
drive   = hslider("Drive", 0.5, 0.5, 4.0, 0.01);
mixSat  = hslider("Sat Mix", 0, 0.0, 1.0, 0.01);
sat(x)  = x * (1.0 - mixSat) + mixSat * (ma.tanh(x * drive) / drive);

// ---- Full stereo chain ----
msProcess(l, r) = mid + side * width * sdMod, mid - side * width * sdMod
with {
    mid  = 0.5 * (l + r);
    side = 0.5 * (l - r);
};

process = _,_ : (eq, eq) : (*(amMod), *(amMod))
            : msProcess
            : (sat, sat)
            : (*(gOut), *(gOut));

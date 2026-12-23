#!/usr/bin/env python3
"""
Generate publication-grade IEEE VIS / Swiss Editorial vector PDF figures for
IEEE ICME 2027 directly from audited experiment JSON/JSONL logs (zero hardcoded data!).

Design System (Light-Paper Swiss Studio / Braun Precision Palette):
  - Focus (Ours / BL-Audio) : #1E6B5E  (Low-Sat Deep Pine Teal, solid circle — verified/precision!)
  - Secondary (DeepSeek)    : #C49312  (Deep Signal Ochre, solid diamond — colorblind-safe pair!)
  - Strong Baseline (Coord) : #1D1D1C  (Charcoal Ink, solid square)
  - Mid Baseline (CMA-ES)   : #76756D  (Warm Stone, hollow square)
  - Muted (Audio-Only)      : #9E9B90  (Warm Concrete, hollow circle)
  - Warm Paper Surface      : #F6F4EE  / Hairline Rule #D8D5CB / Soft Teal Tint #EBF4F1
  - Sharp 0px geometry, Helvetica Neue + Menlo, direct labeling, zero error-red overload.
"""
import json
import os
import subprocess
from pathlib import Path
import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.lines import Line2D
from matplotlib.patches import Rectangle

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "results"
OUT = ROOT / "figures_out"
OUT.mkdir(parents=True, exist_ok=True)

plt.rcParams.update({
    "font.family": "sans-serif",
    "font.sans-serif": ["Helvetica Neue", "Helvetica", "Arial", "DejaVu Sans"],
    "mathtext.fontset": "dejavusans",
    "font.size": 7.8,
    "axes.titlesize": 8.3,
    "axes.labelsize": 7.6,
    "xtick.labelsize": 6.9,
    "ytick.labelsize": 7.1,
    "legend.fontsize": 6.3,
    "axes.linewidth": 0.65,
    "axes.edgecolor": "#B8B5AB",
    "xtick.color": "#41413E",
    "ytick.color": "#1D1D1C",
    "xtick.major.width": 0.6,
    "ytick.major.width": 0.0,
    "grid.linewidth": 0.45,
    "grid.color": "#E2DFD5",
    "grid.alpha": 0.85,
    "pdf.fonttype": 42,
    "ps.fonttype": 42,
})

# Swiss Studio — Light Paper Print Palette (Braun Deep Pine Teal Focus)
C_FOCUS    = "#1E6B5E"  # Primary Focus: Ours (BL-Audio) — calm, verified deep pine teal
C_FOCUS_LN = "#BDDAD4"  # Subtle teal dumbbell inner highlight
C_FOCUS_BG = "#EAF3F0"  # Soft sage-teal gap tint
C_OCHRE    = "#C49312"  # Secondary Accent: DeepSeek BL-Text (0 audio)
C_INK      = "#1D1D1C"  # Structural Charcoal: Fixed Coord+ES (540)
C_STONE    = "#76756D"  # Warm Stone: Fixed CMA-ES (540)
C_MUTED    = "#9B988E"  # Warm Concrete: Audio-Only MLLM
C_PAPER    = "#F6F4EE"  # Alabaster Warm Paper Band
C_RULE     = "#D8D5CB"  # Swiss Hairline Rule


def load_jsonl(path):
    with open(path, "r", encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def get_held(r):
    return r.get("heldOut") or r.get("disjointStereo")


def load_bypass_map():
    doc = json.loads((RES / "invafx12_astra_5way_disjoint_stereo.json").read_text())
    return {r["taskId"]: r["mean"] for r in doc["bypassRows"]}


# =========================================================================
# FIGURE 1: Render handcrafted Swiss-studio SVG -> embedded vector PDF
# =========================================================================
def make_fig1_architecture():
    import shutil
    svg_path = ROOT / "assets" / "fig1_architecture.svg"
    pdf_path = OUT / "fig1_architecture.pdf"
    rsvg = shutil.which("rsvg-convert")
    if not rsvg or not svg_path.exists():
        print("Skipping fig1_architecture.pdf (rsvg-convert or assets/fig1_architecture.svg not found).")
        return
    env = dict(os.environ, PANGOCAIRO_BACKEND="fc")
    subprocess.run(
        [rsvg, "-f", "pdf", "-o", str(pdf_path), str(svg_path)],
        check=True,
        env=env,
    )


# =========================================================================
# FIGURE 2: InvAFx-12 Per-Family Cleveland Dot / Dumbbell Range Plot
# =========================================================================
def make_fig2_invafx12():
    byp = load_bypass_map()
    cross  = load_jsonl(RES / "invafx12_v2stereo_crossmodel.jsonl")
    direct = load_jsonl(RES / "audit_clean_direct_baselines.jsonl")
    ast_s2 = load_jsonl(RES / "audit_multiseed_astra_s2.jsonl")
    ast_s3 = load_jsonl(RES / "audit_multiseed_astra_s3.jsonl")
    ast_s4 = load_jsonl(RES / "audit_multiseed_astra_s4.jsonl")
    ds_s2  = load_jsonl(RES / "audit_multiseed_deepseek_s2.jsonl")
    ds_s3  = load_jsonl(RES / "audit_multiseed_deepseek_s3.jsonl")
    stito_coord = json.loads((RES / "invafx12_v2stereo_stito540.json").read_text())
    stito_cmaes = json.loads((RES / "audit_cmaes_and_rtf.json").read_text())["cmaesFixedRack12"]

    ds_s1   = [r for r in cross if r["modelId"] == "deepseek" and r["condition"] == "bilevel_text"]
    ast_aud = [r for r in direct if r["condition"] == "audio_only"]

    fam_order = [
        ("nonlinear",          "Nonlinear"),
        ("spectral",           "Spectral / Spatial"),
        ("dynamics",           "Dynamics"),
        ("modulation",         "Modulation"),
        ("time_space",         "Time / Reverb"),
        ("non_faust_blackbox", "Pure-JS Black-Box\n(0 Faust GT)"),
    ]

    def fam_mean(rows_list, fam, key="logMelL1Db"):
        vals = []
        for rows in rows_list:
            for r in rows:
                if r["family"] == fam:
                    if r.get("compiled", True) and get_held(r)[key] < 500:
                        vals.append(get_held(r)[key])
                    else:
                        vals.append(byp[r["taskId"]][key])
        return float(np.mean(vals))

    m_aud = [fam_mean([ast_aud], f) for f, _ in fam_order]
    m_cma = [fam_mean([stito_cmaes], f) for f, _ in fam_order]
    m_crd = [fam_mean([stito_coord], f) for f, _ in fam_order]
    m_ds  = [fam_mean([ds_s1, ds_s2, ds_s3], f) for f, _ in fam_order]
    m_our = [fam_mean([ast_s2, ast_s3, ast_s4], f) for f, _ in fam_order]

    fig, ax = plt.subplots(figsize=(3.55, 2.38))
    y = np.arange(len(fam_order))[::-1]  # top to bottom

    # Subtle warm highlight strip for Non-Faust Pure-JS Black-Box (bottom row y=0)
    ax.axhspan(-0.46, 0.46, color=C_PAPER, zorder=0)
    ax.axhline(0.46, color=C_RULE, linewidth=0.6, zorder=1)

    for i, yi in enumerate(y):
        # Full-width hairline track
        ax.axhline(yi, color="#ECE9DF", linewidth=0.65, zorder=1)
        # Dumbbell connector from Ours -> Audio-Only showing error drop
        lo, hi = min(m_our[i], m_aud[i]), max(m_our[i], m_aud[i])
        ax.plot([lo, hi], [yi, yi], color="#DFDCD2", linewidth=2.6, solid_capstyle="butt", zorder=2)
        if m_our[i] < m_aud[i]:
            ax.plot([m_our[i], m_aud[i]], [yi, yi], color=C_FOCUS_LN, linewidth=1.35, zorder=2.5)

    # Tiny vertical dodge ONLY on near-coincident points so every marker is 100% legible
    y_aud = y.astype(float).copy()
    y_cma = y.astype(float).copy()
    y_crd = y.astype(float).copy()
    y_ds  = y.astype(float).copy()
    y_our = y.astype(float).copy()
    # Dynamics (i=2): BL-Audio 1.42 vs Coord+ES 1.40; DeepSeek 1.77 vs CMA-ES 1.76
    y_crd[2] -= 0.14
    y_our[2] += 0.11
    y_cma[2] -= 0.11
    y_ds[2]  += 0.11
    # Modulation (i=3): DeepSeek 3.17 vs Audio-Only 3.16 are nearly coincident
    y_ds[3]  += 0.10
    y_aud[3] -= 0.10

    # Plot geometric markers (distinct shapes + luminance = 100% print-safe!)
    ax.scatter(m_aud, y_aud, s=26, facecolors="#FFFFFF", edgecolors=C_MUTED, linewidths=1.15, marker="o", zorder=4, label="Audio-Only")
    ax.scatter(m_cma, y_cma, s=24, facecolors="#FFFFFF", edgecolors=C_STONE, linewidths=1.05, marker="s", zorder=4.5, label="CMA-ES (540)")
    ax.scatter(m_crd, y_crd, s=24, facecolors=C_INK,     edgecolors=C_INK,   linewidths=0.6,  marker="s", zorder=5, label="Coord+ES (540)")
    ax.scatter(m_ds,  y_ds,  s=28, facecolors=C_OCHRE,   edgecolors="#FFFFFF", linewidths=0.45, marker="D", zorder=5.5, label="DeepSeek (3S)")
    ax.scatter(m_our, y_our, s=44, facecolors=C_FOCUS,   edgecolors="#FFFFFF", linewidths=0.65, marker="o", zorder=6, label="BL-Audio (3S)")

    # Direct numeric labels for Ours — consistently left of focus dot (zero collision!)
    for i, yi in enumerate(y):
        val = m_our[i]
        ax.text(val - 0.17, y_our[i], f"{val:.2f}", ha="right", va="center",
                fontsize=6.5, fontweight="bold", color=C_FOCUS, zorder=7)
        if i == 4:  # Time / Reverb: Coord+ES oracle freeverb sits to the left
            ax.annotate("oracle\nfreeverb", xy=(m_crd[i] - 0.05, yi - 0.07), xytext=(0.35, yi - 0.30),
                        fontsize=5.5, style="italic", color=C_STONE, ha="left", va="top",
                        arrowprops=dict(arrowstyle="-|>", color=C_STONE, lw=0.6, mutation_scale=6))

    ax.set_yticks(y)
    ax.set_yticklabels([lbl for _, lbl in fam_order], fontsize=7.0, color=C_INK)
    ax.get_yticklabels()[-1].set_fontweight("bold")
    ax.set_xlim(0.0, 5.55)
    ax.set_ylim(-0.58, len(fam_order) - 0.42)
    ax.set_xticks([0, 1, 2, 3, 4, 5])
    ax.set_xlabel(r"Unoptimized Log-Mel* L1 (dB, lower is better $\leftarrow$)", fontsize=7.2, color=C_INK, labelpad=3)
    ax.set_title("InvAFx-12 Per-Family Breakdown (Disjoint Stereo)", loc="left",
                 fontweight="bold", fontsize=8.0, color=C_INK, pad=28)

    ax.xaxis.grid(True, linestyle="-", linewidth=0.45, color="#ECE9DF", zorder=0)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.spines["left"].set_visible(False)

    # Two-row Gestalt Swiss legend: Row 1 (chromatic) = Ours (Bi-Level), Row 2 (neutral) = Baselines
    h_ours = [
        Line2D([0], [0], marker="o", color="none", markerfacecolor=C_FOCUS, markeredgecolor="#FFFFFF", markersize=6.2, label="Ours: BL-Audio (Astra, 3S)"),
        Line2D([0], [0], marker="D", color="none", markerfacecolor=C_OCHRE, markeredgecolor="#FFFFFF", markersize=4.8, label="Ours: BL-Text (DeepSeek, 3S)"),
    ]
    h_base = [
        Line2D([0], [0], marker="s", color="none", markerfacecolor=C_INK, markeredgecolor=C_INK, markersize=4.5, label="Fixed Coord+ES"),
        Line2D([0], [0], marker="s", color="none", markerfacecolor="#FFFFFF", markeredgecolor=C_STONE, markeredgewidth=1.0, markersize=4.5, label="Fixed CMA-ES"),
        Line2D([0], [0], marker="o", color="none", markerfacecolor="#FFFFFF", markeredgecolor=C_MUTED, markeredgewidth=1.0, markersize=4.8, label="Audio-Only (Astra)"),
    ]
    leg1 = ax.legend(handles=h_ours, loc="lower left", bbox_to_anchor=(-0.03, 1.095),
                     ncol=2, frameon=False, fontsize=5.65, handletextpad=0.22, columnspacing=0.65)
    ax.add_artist(leg1)
    ax.legend(handles=h_base, loc="lower left", bbox_to_anchor=(-0.03, 1.005),
              ncol=3, frameon=False, fontsize=5.65, handletextpad=0.22, columnspacing=0.60)

    fig.tight_layout(pad=0.28)
    fig.savefig(OUT / "fig2_invafx12_main.pdf", bbox_inches="tight", dpi=300)
    plt.close(fig)


# =========================================================================
# FIGURE 3 (Paper Fig. 4): Swiss Dual-Panel
#   (a) Gap-Shaded 9-Round Trajectory with Direct Margin Labels
#   (b) Regime Crossover Slope Chart (Iconic X-Crossover!)
# =========================================================================
def make_fig3_boundaries():
    r9_rows = json.loads((RES / "audit_clean_9round_audio.json").read_text())
    p1_old  = json.loads((RES / "invafx12_p1_boundaries.json").read_text())
    h_new   = json.loads((RES / "audit_heavy_6stage.json").read_text())
    astra5  = load_jsonl(RES / "invafx12_v2stereo_astra5way.jsonl")
    ast_s2  = load_jsonl(RES / "audit_multiseed_astra_s2.jsonl")
    ast_s3  = load_jsonl(RES / "audit_multiseed_astra_s3.jsonl")
    ast_s4  = load_jsonl(RES / "audit_multiseed_astra_s4.jsonl")
    direct  = load_jsonl(RES / "audit_clean_direct_baselines.jsonl")
    stito_coord = json.loads((RES / "invafx12_v2stereo_stito540.json").read_text())
    stito_cmaes = json.loads((RES / "audit_cmaes_and_rtf.json").read_text())["cmaesFixedRack12"]

    ast_txt = [r for r in astra5 if r["condition"] == "bilevel_text"]
    ast_aud = [r for r in direct if r["condition"] == "audio_only"]

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.12, 2.32), gridspec_kw={"width_ratios": [1.22, 1.0]})

    # --- Panel (a): 9-Round Ceiling with Direct Margin Labels + Shaded Gap ---
    byp_map = load_bypass_map()
    p1_ids = [r["taskId"] for r in r9_rows]
    rounds = np.arange(1, 10)
    mat = np.full((len(r9_rows), 9), np.nan)
    for i, r in enumerate(r9_rows):
        for tr in r["roundTrace"]:
            if 1 <= tr["r"] <= 9:
                mat[i, tr["r"] - 1] = tr["disjMR"] if "disjMR" in tr else byp_map[r["taskId"]]["mrStftDb"]
        cbest = np.minimum.accumulate(mat[i])
        ax1.plot(rounds, cbest, color=C_MUTED, alpha=0.22, linewidth=0.75, zorder=1)

    mean_r = np.nanmean(mat, axis=0)
    cbest_mat = np.minimum.accumulate(mat, axis=1)
    cum_oracle = np.nanmean(cbest_mat, axis=0)
    sel_mean = float(np.mean([r["bestHeldOut"]["mrStftDb"] for r in r9_rows]))

    m_cma4 = float(np.mean([get_held(x)["mrStftDb"] for x in stito_cmaes if x["taskId"] in p1_ids]))
    m_crd4 = float(np.mean([get_held(x)["mrStftDb"] for x in stito_coord if x["taskId"] in p1_ids]))
    m_blt4 = float(np.mean([get_held(x)["mrStftDb"] for x in ast_txt if x["taskId"] in p1_ids]))
    m_bla4 = float(np.mean([[get_held(x)["mrStftDb"] for x in s if x["taskId"] in p1_ids] for s in (ast_s2, ast_s3, ast_s4)]))

    # Soft pine-teal gap band between Audio-Only Oracle & BL-Audio 3S
    ax1.fill_between(rounds, m_bla4, cum_oracle, color=C_FOCUS_BG, alpha=0.82, zorder=0.5)

    # Reference horizontals bounded strictly to x=1..9 so right-margin labels sit in pristine whitespace!
    ax1.plot([1, 9], [m_cma4, m_cma4], color=C_STONE, linestyle=":",  linewidth=1.0,  zorder=2)
    ax1.plot([1, 9], [m_crd4, m_crd4], color=C_INK,   linestyle="--", linewidth=0.9,  alpha=0.72, zorder=2)
    ax1.plot([1, 9], [m_blt4, m_blt4], color=C_OCHRE, linestyle="-.", linewidth=1.05, zorder=2.5)
    ax1.plot([1, 9], [m_bla4, m_bla4], color=C_FOCUS, linestyle="-",  linewidth=1.95, zorder=4)

    # Audio-only curves
    ax1.plot(rounds, mean_r, color=C_MUTED, linestyle="--", marker="o", markersize=2.8,
             markerfacecolor="#FFFFFF", markeredgecolor=C_STONE, markeredgewidth=0.8,
             linewidth=1.1, zorder=3, label="Audio-Only Round-r")
    ax1.plot(rounds, cum_oracle, color=C_INK, linestyle="-", marker="o", markersize=3.0,
             markerfacecolor=C_INK, linewidth=1.35, zorder=3.5, label="Audio-Only Cum. Best")

    # Double-headed gap arrow cleanly inside whitespace (x=7.2)
    pct = 100.0 * (m_bla4 - sel_mean) / sel_mean
    ax1.annotate("", xy=(7.15, m_bla4 + 0.06), xytext=(7.15, cum_oracle[6] - 0.06),
                 arrowprops=dict(arrowstyle="<->", color=C_FOCUS, lw=1.05, mutation_scale=7), zorder=5)
    ax1.text(6.92, 0.5 * (m_bla4 + cum_oracle[6]) + 0.52, f"{pct:.1f}%\ngap", ha="right", va="center",
             fontsize=6.5, fontweight="bold", color=C_FOCUS,
             bbox=dict(boxstyle="square,pad=0.14", fc="#FFFFFF", ec="none", alpha=0.88), zorder=6)

    # Direct right-margin labels in pristine empty space (ZERO line-over-text crossing!)
    xr = 9.22
    ax1.text(xr, cum_oracle[-1] + 0.05, f"Audio-Only ({cum_oracle[-1]:.2f}; sel {sel_mean:.2f})",
             ha="left", va="center", fontsize=5.8, fontweight="bold", color=C_INK)
    ax1.text(xr, m_cma4, f"Fixed CMA-ES ({m_cma4:.2f})", ha="left", va="center", fontsize=5.75, color=C_STONE)
    ax1.text(xr, m_crd4, f"Fixed Coord+ES ({m_crd4:.2f})", ha="left", va="center", fontsize=5.75, color=C_INK)
    ax1.text(xr, m_blt4, f"Ours: BL-Text (Astra, {m_blt4:.2f})", ha="left", va="center", fontsize=5.6, color="#9E7308", fontweight="bold")
    ax1.text(xr, m_bla4, f"Ours: BL-Audio ({m_bla4:.2f})", ha="left", va="center", fontsize=5.9, color=C_FOCUS, fontweight="bold")

    ax1.set_xticks(rounds)
    ax1.set_xlim(0.75, 14.35)  # right margin room for direct labels
    ax1.set_xticks(rounds)
    ax1.set_ylim(1.0, 6.75)
    ax1.set_yticks([1, 2, 3, 4, 5, 6])
    ax1.set_xlabel("Audio-Only Iterative Refinement Round (r)", fontsize=7.2, color=C_INK)
    ax1.set_ylabel(r"Disjoint Stereo MR-STFT (dB, $\downarrow$)", fontsize=7.2, color=C_INK)
    ax1.set_title("(a) 9-Round Audio-Only Ceiling vs. 3-Round Bi-Level", loc="left",
                  fontweight="bold", fontsize=7.9, color=C_INK, pad=6)
    ax1.yaxis.grid(True, linestyle="-", linewidth=0.45, color="#ECE9DF", zorder=0)
    ax1.spines["top"].set_visible(False)
    ax1.spines["right"].set_visible(False)
    # Minimal 2-item inline micro-legend for round-r vs cum. best
    ax1.legend(loc="upper right", bbox_to_anchor=(0.74, 0.99), frameon=False, fontsize=5.7, handlelength=1.6)

    # --- Panel (b): Iconic Regime Crossover Slope Chart ---
    non_oracle = [r["taskId"] for r in stito_coord if r["taskId"] not in ("afx_05_punchy_bus_comp", "afx_10_dark_hall_reverb")]
    bb_ids = ["afx_11_bbjs_comp_fuzz_eq", "afx_12_bbjs_tilt_pingpong"]

    def grp_mean(rows_list, ids):
        return float(np.mean([get_held(r)["mrStftDb"] for rows in rows_list for r in rows if r["taskId"] in ids]))

    p2_old = p1_old["p2_heavy6StageBoundary"]
    regimes = ["2–4 Stage FX\n(10 Non-Oracle)", "Pure-JS\nBlack-Box (2)", "6-Stage Heavy\nReverb (2)"]

    v_aud = [grp_mean([ast_aud], non_oracle), grp_mean([ast_aud], bb_ids), float(np.mean([x["astra_audio3"]["mrStftDb"] for x in p2_old]))]
    v_cma = [grp_mean([stito_cmaes], non_oracle), grp_mean([stito_cmaes], bb_ids), float(np.mean([x["cmaes_540"]["mrStftDb"] for x in h_new]))]
    v_crd = [grp_mean([stito_coord], non_oracle), grp_mean([stito_coord], bb_ids), float(np.mean([x["stito_540"]["mrStftDb"] for x in p2_old]))]
    v_bl  = [grp_mean([ast_s2, ast_s3, ast_s4], non_oracle), grp_mean([ast_s2, ast_s3, ast_s4], bb_ids), float(np.mean([x["astra_tools_bilevel"]["heldOut"]["mrStftDb"] for x in h_new]))]

    x = np.array([0.0, 1.0, 2.0])

    # Highlight 6-Stage Reverb Masking zone on right
    ax2.axvspan(1.48, 2.38, color=C_PAPER, zorder=0)
    ax2.axvline(1.48, color=C_RULE, linestyle="--", linewidth=0.75, zorder=1)
    ax2.text(1.93, 8.78, "REVERB-MASKING\nCROSSOVER", ha="center", va="top",
             fontsize=5.6, fontweight="bold", color=C_STONE)

    # Vertical regime hairlines
    for xi in x:
        ax2.axvline(xi, color="#ECE9DF", linewidth=0.6, zorder=0.5)

    # Connected slope curves
    ax2.plot(x, v_aud, color=C_MUTED, linestyle="--", linewidth=1.15, marker="o", markersize=4.6,
             markerfacecolor="#FFFFFF", markeredgecolor=C_STONE, markeredgewidth=1.0, zorder=3, label="Audio-Only*")
    ax2.plot(x, v_cma, color=C_STONE, linestyle=":",  linewidth=1.25, marker="s", markersize=4.4,
             markerfacecolor="#FFFFFF", markeredgecolor=C_STONE, markeredgewidth=1.0, zorder=3.5, label="Fixed CMA-ES")
    ax2.plot(x, v_crd, color=C_INK,   linestyle="-",  linewidth=1.35, marker="s", markersize=4.4,
             markerfacecolor=C_INK, markeredgecolor=C_INK, zorder=4, label="Fixed Coord+ES")
    ax2.plot(x, v_bl,  color=C_FOCUS, linestyle="-",  linewidth=2.2, marker="o", markersize=5.6,
             markerfacecolor=C_FOCUS, markeredgecolor="#FFFFFF", markeredgewidth=0.65, zorder=5, label="Ours: BL-Audio")

    # Crisp value annotations at key vertices (100% clear of spines and lines!)
    # x=0
    ax2.text(0.0,   v_aud[0] + 0.28, f"{v_aud[0]:.2f}", ha="center", va="bottom", fontsize=5.8, color=C_STONE)
    ax2.text(0.0,   v_cma[0] + 0.24, f"{v_cma[0]:.2f}", ha="center", va="bottom", fontsize=5.7, color=C_STONE)
    ax2.text(-0.08, v_crd[0],        f"{v_crd[0]:.2f}", ha="right",  va="center", fontsize=5.7, color=C_INK)
    ax2.text(0.0,   v_bl[0]  - 0.34, f"{v_bl[0]:.2f}",  ha="center", va="top",    fontsize=6.2, fontweight="bold", color=C_FOCUS)
    # x=1
    ax2.text(1.0,   v_aud[1] + 0.28, f"{v_aud[1]:.2f}", ha="center", va="bottom", fontsize=5.8, color=C_STONE)
    ax2.text(1.0,   v_cma[1] + 0.25, f"{v_cma[1]:.2f}", ha="center", va="bottom", fontsize=5.7, color=C_STONE)
    ax2.text(0.86,  v_crd[1] + 0.14, f"{v_crd[1]:.2f}", ha="right",  va="center", fontsize=5.7, color=C_INK,
             bbox=dict(boxstyle="square,pad=0.05", fc="#FFFFFF", ec="none", alpha=0.85), zorder=6)
    ax2.text(1.0,   v_bl[1]  - 0.36, f"{v_bl[1]:.2f}",  ha="center", va="top",    fontsize=6.2, fontweight="bold", color=C_FOCUS)
    # x=2
    ax2.text(2.07, v_aud[2],        f"{v_aud[2]:.2f}", ha="left", va="center", fontsize=5.8, color=C_STONE)
    ax2.text(2.07, v_bl[2],         f"{v_bl[2]:.2f}",  ha="left", va="center", fontsize=6.2, fontweight="bold", color=C_FOCUS)
    ax2.text(2.07, v_cma[2] + 0.28, f"{v_cma[2]:.2f}", ha="left", va="center", fontsize=5.7, color=C_STONE)
    ax2.text(2.07, v_crd[2] - 0.26, f"{v_crd[2]:.2f}", ha="left", va="center", fontsize=5.8, fontweight="bold", color=C_INK)

    ax2.set_xticks(x)
    ax2.set_xticklabels(regimes, fontsize=6.5, color=C_INK)
    ax2.set_xlim(-0.38, 2.44)
    ax2.set_ylim(1.2, 9.05)
    ax2.set_yticks([2, 4, 6, 8])
    ax2.set_title("(b) Complexity Scaling & Regime Crossover", loc="left",
                  fontweight="bold", fontsize=7.9, color=C_INK, pad=6)
    ax2.yaxis.grid(True, linestyle="-", linewidth=0.45, color="#ECE9DF", zorder=0)
    ax2.spines["top"].set_visible(False)
    ax2.spines["right"].set_visible(False)
    ax2.legend(loc="upper left", bbox_to_anchor=(0.0, 1.00), ncol=2, frameon=False,
               fontsize=5.6, handlelength=1.9, columnspacing=0.95, handletextpad=0.35)

    fig.tight_layout(pad=0.45)
    fig.savefig(OUT / "fig3_boundaries.pdf", bbox_inches="tight", dpi=300)
    plt.close(fig)


# =========================================================================
# FIGURE 4 (Paper Fig. 5): InvSynth-4 Horizontal Dumbbell / Cleveland Dot Plot
# =========================================================================
def make_fig4_invsynth4():
    syn = load_jsonl(RES / "invsynth4_clean_results.jsonl")
    fix_crd = json.loads((RES / "invsynth4_fixed_subtractive_540.json").read_text())
    fix_cma = json.loads((RES / "audit_cmaes_and_rtf.json").read_text())["cmaesFixedSynth4"]
    plainsine_mr = json.loads((RES / "invsynth4_plainsine.json").read_text())["mean"]["mrStftDb"]

    tasks = [
        ("syn_01_subtractive_acid",  "Acid Subtractive"),
        ("syn_02_fm_bell_ep",        "FM Bell (1:2)"),
        ("syn_03_karplus_pluck",     "Waveguide Pluck"),
        ("syn_04_stereo_detune_pad", "Stereo Detune Pad"),
    ]

    def vals(spec):
        out = []
        for tid, _ in tasks:
            if spec == "cma":
                r = next(x for x in fix_cma if x["taskId"] == tid)
            elif spec == "coord":
                r = next(x for x in fix_crd if x["taskId"] == tid)
            else:
                r = next(x for x in syn if x["spec"] == spec and x["taskId"] == tid)
            out.append(r["heldOut"]["mrStftDb"])
        out.append(float(np.mean(out)))
        return out

    v_aud = vals("astra:audio_only")
    v_cma = vals("cma")
    v_crd = vals("coord")
    v_ds  = vals("deepseek:bilevel_text")
    v_our = vals("astra:bilevel_audio")

    fig, ax = plt.subplots(figsize=(3.55, 2.24))
    y = np.arange(len(tasks) + 1)[::-1]

    # Highlight Mean row at bottom (y=0)
    ax.axhspan(-0.46, 0.46, color=C_PAPER, zorder=0)
    ax.axhline(0.46, color=C_RULE, linewidth=0.7, zorder=1)

    for i, yi in enumerate(y):
        ax.axhline(yi, color="#ECE9DF", linewidth=0.65, zorder=1)
        ax.plot([v_our[i], v_aud[i]], [yi, yi], color="#DFDCD2", linewidth=2.6, solid_capstyle="butt", zorder=2)
        ax.plot([v_our[i], v_aud[i]], [yi, yi], color=C_FOCUS_LN, linewidth=1.35, zorder=2.5)

    # Tiny vertical dodge ONLY on near-coincident points so every marker is 100% legible
    y_aud = y.astype(float).copy()
    y_cma = y.astype(float).copy()
    y_crd = y.astype(float).copy()
    y_ds  = y.astype(float).copy()
    # Acid Subtractive (i=0): DeepSeek 5.47 vs Audio-Only 5.56
    y_aud[0] += 0.09
    y_ds[0]  -= 0.09
    # Waveguide Pluck (i=2): Coord+ES 6.80 vs CMA-ES 6.85
    y_crd[2] -= 0.09
    y_cma[2] += 0.09

    ax.scatter(v_aud, y_aud, s=26, facecolors="#FFFFFF", edgecolors=C_MUTED, linewidths=1.15, marker="o", zorder=4)
    ax.scatter(v_cma, y_cma, s=24, facecolors="#FFFFFF", edgecolors=C_STONE, linewidths=1.05, marker="s", zorder=4.5)
    ax.scatter(v_crd, y_crd, s=24, facecolors=C_INK,     edgecolors=C_INK,   linewidths=0.6,  marker="s", zorder=5)
    ax.scatter(v_ds,  y_ds,  s=28, facecolors=C_OCHRE,   edgecolors="#FFFFFF", linewidths=0.45, marker="D", zorder=5.5)
    ax.scatter(v_our, y,     s=46, facecolors=C_FOCUS,   edgecolors="#FFFFFF", linewidths=0.65, marker="o", zorder=6)

    for i, yi in enumerate(y):
        ax.text(v_our[i] - 0.38, yi, f"{v_our[i]:.2f}", ha="right", va="center",
                fontsize=6.5, fontweight="bold", color=C_FOCUS, zorder=7)

    # Elegant off-scale PlainSine callout at right margin
    ax.text(13.6, 0.0, rf"PlainSine: {plainsine_mr:.2f} dB $\rightarrow$", ha="right", va="center",
            fontsize=5.7, style="italic", color=C_STONE)

    ax.set_yticks(y)
    ax.set_yticklabels([lbl for _, lbl in tasks] + ["Mean (4 Synths)"], fontsize=7.0, color=C_INK)
    ax.get_yticklabels()[-1].set_fontweight("bold")
    ax.set_xlim(0.0, 13.8)
    ax.set_ylim(-0.58, len(tasks) + 0.58)
    ax.set_xticks([0, 2, 4, 6, 8, 10, 12])
    ax.set_xlabel(r"Held-Out Control MR-STFT (dB, lower is better $\leftarrow$)", fontsize=7.2, color=C_INK, labelpad=3)
    ax.set_title("InvSynth-4 (Zero-Hint): Unseen Melody & Chords", loc="left",
                 fontweight="bold", fontsize=8.0, color=C_INK, pad=28)

    ax.xaxis.grid(True, linestyle="-", linewidth=0.45, color="#ECE9DF", zorder=0)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.spines["left"].set_visible(False)

    # Two-row Gestalt Swiss legend: Row 1 (chromatic) = Ours (Bi-Level), Row 2 (neutral) = Baselines
    h_ours = [
        Line2D([0], [0], marker="o", color="none", markerfacecolor=C_FOCUS, markeredgecolor="#FFFFFF", markersize=6.2, label="Ours: BL-Audio (Astra)"),
        Line2D([0], [0], marker="D", color="none", markerfacecolor=C_OCHRE, markeredgecolor="#FFFFFF", markersize=4.8, label="Ours: BL-Text (DeepSeek)"),
    ]
    h_base = [
        Line2D([0], [0], marker="s", color="none", markerfacecolor=C_INK, markeredgecolor=C_INK, markersize=4.5, label="Fixed Coord+ES"),
        Line2D([0], [0], marker="s", color="none", markerfacecolor="#FFFFFF", markeredgecolor=C_STONE, markeredgewidth=1.0, markersize=4.5, label="Fixed CMA-ES"),
        Line2D([0], [0], marker="o", color="none", markerfacecolor="#FFFFFF", markeredgecolor=C_MUTED, markeredgewidth=1.0, markersize=4.8, label="Audio-Only (Astra)"),
    ]
    leg1 = ax.legend(handles=h_ours, loc="lower left", bbox_to_anchor=(-0.03, 1.095),
                     ncol=2, frameon=False, fontsize=5.65, handletextpad=0.22, columnspacing=0.65)
    ax.add_artist(leg1)
    ax.legend(handles=h_base, loc="lower left", bbox_to_anchor=(-0.03, 1.005),
              ncol=3, frameon=False, fontsize=5.65, handletextpad=0.22, columnspacing=0.60)

    fig.tight_layout(pad=0.28)
    fig.savefig(OUT / "fig4_invsynth4.pdf", bbox_inches="tight", dpi=300)
    plt.close(fig)


if __name__ == "__main__":
    make_fig1_architecture()
    make_fig2_invafx12()
    make_fig3_boundaries()
    make_fig4_invsynth4()
    print("Generated all 4 Swiss-studio VIS-grade vector PDFs in", OUT)

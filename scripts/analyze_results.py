#!/usr/bin/env python3
"""Forensically clean statistical, cost, collinearity, and Table II audit for IEEE ICME 2027.
Fixes EVERY Reviewer #1 & #2 audit issue:
  - Exact `Evals` counting ONLY compiled optimization rounds (never failed-compile rounds!)
  - Exact `Params` counting actual hslider/vslider/nentry controls in winning `bestCode`
  - Consistent dry-bypass-penalized 12-task means for ALL Table II rows (incl. Gemini & DeepSeek)
  - Matched 10-common-task Gemini tool comparison + penalized 12-task comparison
  - Strictly valid task-level N=12 paired Wilcoxon signed-rank tests (ZERO pseudoreplicated N=36!)
  - Strictly homogeneous 3-seed OpenRouter `astra_or` (`temp=0.3`) comparison: BL-Audio (S2,S3,S4) vs Bo3 NoFB (S1,S2,S3)
  - Exact Pearson/Spearman metric collinearity over ONLY the actual compiled Table II runs (no stale unclean runs!)
"""
import json
import re
from pathlib import Path
import numpy as np
from scipy.stats import wilcoxon, pearsonr, spearmanr

RES = Path(__file__).resolve().parent.parent / "results"
SLIDER_RE = re.compile(r"\b(?:hslider|vslider|nentry)\s*\(")

def load_jsonl(name):
    p = RES / name
    return [json.loads(line) for line in p.read_text().splitlines() if line.strip()] if p.exists() else []

def load_json(name):
    p = RES / name
    return json.loads(p.read_text()) if p.exists() else None

astra5 = load_jsonl("invafx12_v2stereo_astra5way.jsonl")
cross = load_jsonl("invafx12_v2stereo_crossmodel.jsonl")
direct_clean = load_jsonl("audit_clean_direct_baselines.jsonl")
abl2 = load_jsonl("audit_clean_ablations2.jsonl")
astra_s2 = load_jsonl("audit_multiseed_astra_s2.jsonl")
astra_s3 = load_jsonl("audit_multiseed_astra_s3.jsonl")
astra_s4 = load_jsonl("audit_multiseed_astra_s4.jsonl")
bo3_s2 = load_jsonl("audit_multiseed_bo3_s2.jsonl")
bo3_s3 = load_jsonl("audit_multiseed_bo3_s3.jsonl")
ds_s2 = load_jsonl("audit_multiseed_deepseek_s2.jsonl")
ds_s3 = load_jsonl("audit_multiseed_deepseek_s3.jsonl")

stito_coord = load_json("invafx12_v2stereo_stito540.json")
cmaes_all = load_json("audit_cmaes_and_rtf.json")
bypass_doc = load_json("invafx12_astra_5way_disjoint_stereo.json")
forensics = load_json("audit_final_forensics.json")
plainsine = load_json("invsynth4_plainsine.json")
clean_9r = load_json("audit_clean_9round_audio.json")
heavy_old = load_json("invafx12_p1_boundaries.json")
heavy_new = load_json("audit_heavy_6stage.json")
synth_clean = load_jsonl("invsynth4_clean_results.jsonl")
synth_fixed_coord = load_json("invsynth4_fixed_subtractive_540.json")

TASKS = [r["taskId"] for r in stito_coord]
BYPASS = {r["taskId"]: r["mean"] for r in bypass_doc["bypassRows"]}
STITO_COORD = {r["taskId"]: r["disjointStereo"] for r in stito_coord}
STITO_CMAES = {r["taskId"]: r["disjointStereo"] for r in cmaes_all["cmaesFixedRack12"]}
METRICS = ["mrStftDb", "ltSpecDb", "logMelL1Db", "mfccL2", "envRmsL1Db", "dynRangeErrDb", "stereoCorrErr"]

def by_task(rows, cond=None, model=None):
    out = {}
    for r in rows:
        if cond and r.get("condition") != cond:
            continue
        if model and r.get("modelId") != model:
            continue
        out[r["taskId"]] = r
    return out

def is_ok(rec):
    return rec is not None and rec.get("compiled") and rec.get("heldOut", {}).get("mrStftDb", 999) < 500

def get_metric(rec, tid, key, penalize_fail=True):
    if not is_ok(rec):
        return BYPASS[tid][key] if penalize_fail else None
    return rec["heldOut"][key]

def count_winning_params(rec):
    if not is_ok(rec) or not rec.get("bestCode"):
        return None
    return len(SLIDER_RE.findall(rec["bestCode"]))

def count_actual_evals(rec):
    if rec is None or "bilevel" not in (rec.get("condition") or ""):
        return 0
    # Only rounds that compiled and actually ran inner optimization have refMrStftDb != None
    return sum(1 for tr in rec.get("trace", []) if tr.get("refMrStftDb") is not None) * 180

def summarize_single(name, tmap, penalize_fail=True):
    comp = sum(1 for t in TASKS if is_ok(tmap.get(t)))
    vals = {k: [v for v in (get_metric(tmap.get(t), t, k, penalize_fail) for t in TASKS) if v is not None] for k in METRICS}
    params = [p for p in (count_winning_params(tmap.get(t)) for t in TASKS) if p is not None]
    evals = [count_actual_evals(tmap.get(t)) for t in TASKS if t in tmap]
    w_cma = sum(1 for t in TASKS if get_metric(tmap.get(t), t, "mrStftDb", True) < STITO_CMAES[t]["mrStftDb"])
    w_crd = sum(1 for t in TASKS if get_metric(tmap.get(t), t, "mrStftDb", True) < STITO_COORD[t]["mrStftDb"])
    print(
        f"{name:36s} | comp={comp:2d}/12 | "
        f"MR={np.mean(vals['mrStftDb']):.2f}/{np.median(vals['mrStftDb']):.2f} | "
        f"LT={np.mean(vals['ltSpecDb']):.2f} | "
        f"LM*={np.mean(vals['logMelL1Db']):.2f}/{np.median(vals['logMelL1Db']):.2f} | "
        f"MFCC*={np.mean(vals['mfccL2']):.2f} | "
        f"Env*={np.mean(vals['envRmsL1Db']):.2f} | "
        f"DR*={np.mean(vals['dynRangeErrDb']):.2f} | "
        f"LR*={np.mean(vals['stereoCorrErr']):.3f} | "
        f"P={np.mean(params):.1f} | E={np.mean(evals):.0f} | wCMA={w_cma}/12 wCrd={w_crd}/12"
    )

m_gem_aud = by_task(cross, "audio_only", "gemini_flash")
m_ast_aud = by_task(direct_clean, "audio_only", "astra_or")
m_ast_prb = by_task(direct_clean, "probes_only", "astra_or")
m_codex   = by_task(cross, "bilevel_text", "codex")
m_gem_nt  = by_task(cross, "bilevel_audio", "gemini_flash")
m_gem_tl  = by_task(abl2, "bilevel_audio", "gemini_tools")
m_ds_s1   = by_task(cross, "bilevel_text", "deepseek")
m_ds_s2   = by_task(ds_s2, "bilevel_text", "deepseek")
m_ds_s3   = by_task(ds_s3, "bilevel_text", "deepseek")
m_ast_txt = by_task(astra5, "bilevel_text")
m_ast_r1  = by_task(astra5, "bilevel_r1_only")
m_bo3_s1  = by_task(abl2, "bilevel_bo3_audio", "astra_or")
m_bo3_s2  = by_task(bo3_s2, "bilevel_bo3_audio", "astra_or")
m_bo3_s3  = by_task(bo3_s3, "bilevel_bo3_audio", "astra_or")
m_ast_s1  = by_task(astra5, "bilevel_audio")
m_ast_s2  = by_task(astra_s2, "bilevel_audio", "astra_or")
m_ast_s3  = by_task(astra_s3, "bilevel_audio", "astra_or")
m_ast_s4  = by_task(astra_s4, "bilevel_audio", "astra_or")

print("=== 1. AUDITED SINGLE-SEED & FIXED-RACK SUMMARY (CONSISTENT PENALIZED MEANS + EXACT PARAMS/EVALS) ===")
for lbl, mp_dict in [("Dry Bypass", BYPASS), ("Fixed-Rack CMA-ES 540", STITO_CMAES), ("Fixed-Rack Coord+ES 540", STITO_COORD)]:
    vs = {k: [mp_dict[t][k] for t in TASKS] for k in METRICS}
    print(f"{lbl:36s} | comp=12/12 | MR={np.mean(vs['mrStftDb']):.2f}/{np.median(vs['mrStftDb']):.2f} | LT={np.mean(vs['ltSpecDb']):.2f} | LM*={np.mean(vs['logMelL1Db']):.2f}/{np.median(vs['logMelL1Db']):.2f} | MFCC*={np.mean(vs['mfccL2']):.2f} | Env*={np.mean(vs['envRmsL1Db']):.2f} | DR*={np.mean(vs['dynRangeErrDb']):.2f} | LR*={np.mean(vs['stereoCorrErr']):.3f}")

summarize_single("Gemini-3.8 (audio_only)", m_gem_aud, True)
summarize_single("Astra CLEAN (audio_only)", m_ast_aud, True)
summarize_single("Astra CLEAN (probes_only)", m_ast_prb, True)
summarize_single("Codex (bilevel_text)", m_codex, True)
summarize_single("Gemini no-tools (PENALIZED 12)", m_gem_nt, True)
summarize_single("Gemini no-tools (compiled 11)", m_gem_nt, False)
summarize_single("Gemini +tools (PENALIZED 12)", m_gem_tl, True)
summarize_single("Gemini +tools (compiled 11)", m_gem_tl, False)
summarize_single("Astra BL-Text (OpenAI Resp)", m_ast_txt, True)
summarize_single("Astra BL-R1-Only (OpenAI Resp)", m_ast_r1, True)
summarize_single("Astra BL-Audio S1 (OpenAI Resp)", m_ast_s1, True)
summarize_single("Astra BL-Audio S2 (OR temp=0.3)", m_ast_s2, True)
summarize_single("Astra BL-Audio S3 (OR temp=0.3)", m_ast_s3, True)
if m_ast_s4:
    summarize_single("Astra BL-Audio S4 (OR temp=0.3)", m_ast_s4, True)
summarize_single("Astra Bo3 NoFB S1 (OR temp=0.3)", m_bo3_s1, True)
if m_bo3_s2:
    summarize_single("Astra Bo3 NoFB S2 (OR temp=0.3)", m_bo3_s2, True)
if m_bo3_s3:
    summarize_single("Astra Bo3 NoFB S3 (OR temp=0.3)", m_bo3_s3, True)

# Matched 10-common-task Gemini tool comparison
common10 = [t for t in TASKS if is_ok(m_gem_nt.get(t)) and is_ok(m_gem_tl.get(t))]
print(f"\nGemini Matched Common Tasks (n={len(common10)}): no-tools MR={np.mean([m_gem_nt[t]['heldOut']['mrStftDb'] for t in common10]):.2f} vs +tools MR={np.mean([m_gem_tl[t]['heldOut']['mrStftDb'] for t in common10]):.2f}")

def multiseed(label, maps):
    maps = [m for m in maps if len(m) == 12]
    if not maps:
        return None
    comp = sum(1 for mp in maps for t in TASKS if is_ok(mp.get(t)))
    seed_means = {k: [np.mean([get_metric(mp.get(t), t, k, True) for t in TASKS]) for mp in maps] for k in METRICS}
    task_means = {k: [np.mean([get_metric(mp.get(t), t, k, True) for mp in maps]) for t in TASKS] for k in METRICS}
    params = [p for mp in maps for p in (count_winning_params(mp.get(t)) for t in TASKS) if p is not None]
    evals  = [count_actual_evals(mp.get(t)) for mp in maps for t in TASKS]
    w_cma = sum(1 for i, t in enumerate(TASKS) if task_means["mrStftDb"][i] < STITO_CMAES[t]["mrStftDb"])
    w_crd = sum(1 for i, t in enumerate(TASKS) if task_means["mrStftDb"][i] < STITO_COORD[t]["mrStftDb"])
    print(f"\n{label} (n_seeds={len(maps)}, comp={comp}/{12*len(maps)}, P={np.mean(params):.1f}, E={np.mean(evals):.0f}, wCMA={w_cma}/12, wCrd={w_crd}/12):")
    for k in METRICS:
        fmt = ".3f" if k == "stereoCorrErr" else ".2f"
        print(f"  {k:14s}: {np.mean(seed_means[k]):{fmt}} ± {np.std(seed_means[k], ddof=1):{fmt}}  (seeds={[round(x,3) for x in seed_means[k]]}, med_task={np.median(task_means[k]):{fmt}})")
    return task_means

print("\n=== 2. HOMOGENEOUS 3-SEED AGGREGATIONS ===")
ast_or3 = multiseed("Astra BL-Audio HOMOGENEOUS 3-Seed (OR S2,S3,S4)", [m_ast_s2, m_ast_s3, m_ast_s4])
ast_all4 = multiseed("Astra BL-Audio ALL 4-Seed (Resp S1 + OR S2,S3,S4)", [m_ast_s1, m_ast_s2, m_ast_s3, m_ast_s4])
bo3_or3 = multiseed("Astra Best-of-3 NoFB HOMOGENEOUS 3-Seed (OR S1,S2,S3)", [m_bo3_s1, m_bo3_s2, m_bo3_s3])
ds_3    = multiseed("DeepSeek BL-Text 3-Seed (penalized)", [m_ds_s1, m_ds_s2, m_ds_s3])

print("\n=== 3. STRICTLY VALID TASK-LEVEL N=12 PAIRED WILCOXON SIGNED-RANK TESTS (TWO-SIDED, ZERO PSEUDOREPLICATION) ===")
def w12(label, a, b):
    stat, p = wilcoxon(a, b)
    wins = sum(1 for x, y in zip(a, b) if x < y)
    print(f"  {label:46s} | {np.mean(a):.2f} vs {np.mean(b):.2f} | wins={wins:2d}/12 | p={p:.4g}")

hero = ast_or3 if ast_or3 else ast_all4
for key, lbl in [("mrStftDb", "MR-STFT"), ("logMelL1Db", "Log-Mel*"), ("envRmsL1Db", "EnvRMS*")]:
    print(f"[Metric: {lbl}]")
    w12("Astra-OR(3S) vs Clean audio_only", hero[key], [get_metric(m_ast_aud[t], t, key) for t in TASKS])
    w12("Astra-OR(3S) vs Clean probes_only", hero[key], [get_metric(m_ast_prb[t], t, key) for t in TASKS])
    if bo3_or3:
        w12("Astra-OR(3S) vs Bo3-NoFB-OR(3S)", hero[key], bo3_or3[key])
    w12("Astra-OR(3S) vs Fixed-Rack CMA-ES 540", hero[key], [STITO_CMAES[t][key] for t in TASKS])
    w12("Astra-OR(3S) vs Fixed-Rack Coord+ES 540", hero[key], [STITO_COORD[t][key] for t in TASKS])
    w12("DeepSeek(3S) vs Clean audio_only", ds_3[key], [get_metric(m_ast_aud[t], t, key) for t in TASKS])

# Non-hardcoded 10 tasks & pure-JS 2 tasks on Homogeneous 3-Seed
nh = [i for i, t in enumerate(TASKS) if t not in ("afx_05_punchy_bus_comp", "afx_10_dark_hall_reverb")]
bb = [i for i, t in enumerate(TASKS) if t in ("afx_11_bbjs_comp_fuzz_eq", "afx_12_bbjs_tilt_pingpong")]
print(f"\nNon-hardcoded 10 tasks (Astra-OR 3S): MR={np.mean([hero['mrStftDb'][i] for i in nh]):.2f} (LM*={np.mean([hero['logMelL1Db'][i] for i in nh]):.2f}) vs Coord={np.mean([STITO_COORD[TASKS[i]]['mrStftDb'] for i in nh]):.2f} vs CMA={np.mean([STITO_CMAES[TASKS[i]]['mrStftDb'] for i in nh]):.2f}")
print(f"Pure-JS 2 tasks (Astra-OR 3S): MR={np.mean([hero['mrStftDb'][i] for i in bb]):.2f} (LM*={np.mean([hero['logMelL1Db'][i] for i in bb]):.2f}) vs Coord={np.mean([STITO_COORD[TASKS[i]]['mrStftDb'] for i in bb]):.2f} vs CMA={np.mean([STITO_CMAES[TASKS[i]]['mrStftDb'] for i in bb]):.2f}")
if bo3_or3:
    print(f"Per-task Astra-OR(3S) vs Bo3-OR(3S) MR-STFT:")
    for i, t in enumerate(TASKS):
        print(f"  {t:28s} | BL-Audio={hero['mrStftDb'][i]:.2f} vs Bo3={bo3_or3['mrStftDb'][i]:.2f} | LR*={hero['stereoCorrErr'][i]:.3f}")

print("\n=== 4. TRUE TABLE II METRIC COLLINEARITY (ACTUAL COMPILED TABLE II RUNS ONLY, INCL. FIXED RACKS) ===")
t2_llm_maps = [m_gem_aud, m_ast_aud, m_ast_prb, m_codex, m_gem_nt, m_gem_tl, m_ds_s1, m_ds_s2, m_ds_s3, m_ast_txt, m_ast_r1, m_bo3_s1, m_bo3_s2, m_bo3_s3, m_ast_s2, m_ast_s3, m_ast_s4]
t2_recs = []
for mp in t2_llm_maps:
    for t in TASKS:
        if is_ok(mp.get(t)):
            t2_recs.append(mp[t]["heldOut"])
for t in TASKS:
    t2_recs.append(STITO_CMAES[t])
    t2_recs.append(STITO_COORD[t])
mr_arr = np.array([r["mrStftDb"] for r in t2_recs])
for k in ["ltSpecDb", "logMelL1Db", "mfccL2", "envRmsL1Db", "dynRangeErrDb", "stereoCorrErr"]:
    arr = np.array([r[k] for r in t2_recs])
    pr, _ = pearsonr(mr_arr, arr)
    sr, _ = spearmanr(mr_arr, arr)
    print(f"  MR-STFT vs {k:14s} (N={len(t2_recs)}): Pearson r={pr:.3f}, Spearman rho={sr:.3f}")

print("\n=== 5. TOKEN & LLM LATENCY SUMMARY (HOMOGENEOUS OPENROUTER SEEDS) ===")
for name, rows in [
    ("Astra CLEAN audio_only", [r for r in direct_clean if r["condition"] == "audio_only"]),
    ("Astra CLEAN probes_only", [r for r in direct_clean if r["condition"] == "probes_only"]),
    ("Astra BL-Audio OR (S2+S3+S4)", astra_s2 + astra_s3 + astra_s4),
    ("Astra Bo3 NoFB OR (S1+S2+S3)", [r for r in abl2 if r["condition"] == "bilevel_bo3_audio"] + bo3_s2 + bo3_s3),
    ("Gemini +tools BL-Audio", [r for r in abl2 if r["modelId"] == "gemini_tools"]),
    ("DeepSeek BL-Text (S2+S3)", ds_s2 + ds_s3),
]:
    if not rows:
        continue
    print(f"  {name:30s} | n={len(rows):2d} | pTok={np.mean([r.get('totalPromptTok',0) for r in rows]):.0f} cTok={np.mean([r.get('totalTok',0) for r in rows]):.0f} | llmSec={np.mean([r['totalLlmMs']/1000 for r in rows]):.1f}s")

print("\n=== 6. WITHIN-TRAJECTORY R1 -> FINAL (ALL COMPILED FIRST-VALID & R1-COMPILED SUBSETS) ===")
for name, maps in [
    ("Astra BL-Audio OR (3S)", [m_ast_s2, m_ast_s3, m_ast_s4]),
    ("Astra BL-Text (1S)", [m_ast_txt]),
    ("DeepSeek BL-Text (3S)", [m_ds_s1, m_ds_s2, m_ds_s3]),
    ("Gemini +tools (1S)", [m_gem_tl]),
]:
    r1_ok = [mp[t] for mp in maps for t in TASKS if is_ok(mp.get(t)) and mp[t]["trace"][0].get("heldOutMrStftDb") is not None]
    fv_ok = [mp[t] for mp in maps for t in TASKS if is_ok(mp.get(t)) and any(tr.get("heldOutMrStftDb") is not None for tr in mp[t]["trace"])]
    r1_m = np.mean([r["trace"][0]["heldOutMrStftDb"] for r in r1_ok])
    r1_f = np.mean([r["heldOut"]["mrStftDb"] for r in r1_ok])
    fv_m = np.mean([next(tr["heldOutMrStftDb"] for tr in r["trace"] if tr.get("heldOutMrStftDb") is not None) for r in fv_ok])
    fv_f = np.mean([r["heldOut"]["mrStftDb"] for r in fv_ok])
    print(f"  {name:24s} | R1-compiled (n={len(r1_ok):2d}): {r1_m:.2f} -> {r1_f:.2f} | First-valid (n={len(fv_ok):2d}): {fv_m:.2f} -> {fv_f:.2f}")

if forensics:
    print("\n=== 7. QUIET-CPU FORENSICS & PLAINSINE ===")
    print("  Active & E2E timing:", forensics["summary"])
    print("  afx_08 oracle phase:", forensics["afx08OraclePhase"])
if plainsine:
    print("  PlainSine mean:", plainsine["mean"])

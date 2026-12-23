"""Train surrogate models on the pendant dataset, then use them for inverse design.

usage: python scripts/train_surrogate.py --target-mass 4.0 --min-bar 0.6 --min-openings 40
"""
import argparse
import json
import sys
import time
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import pandas as pd  # noqa: E402
from sklearn.metrics import mean_absolute_error, r2_score  # noqa: E402
from sklearn.model_selection import train_test_split  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from khayal_mesh.dataset import ROOT, export, measure  # noqa: E402
from khayal_mesh.surrogate import (CATEGORICAL, FEATURES, RAW, TARGETS, add_features,  # noqa: E402
                                   cross_validate_all, make_models, mape, sample_candidates)

ap = argparse.ArgumentParser()
ap.add_argument("--obj", default="pendant")
ap.add_argument("--target-mass", type=float, default=4.0, help="sterling silver, grams")
ap.add_argument("--min-bar", type=float, default=0.6, help="mm, on the p5 wall thickness")
ap.add_argument("--min-openings", type=int, default=40)
ap.add_argument("--candidates", type=int, default=50000)
ap.add_argument("--seed", type=int, default=0)
args = ap.parse_args()

res = ROOT / "results"
df = pd.read_csv(res / f"{args.obj}_dataset.csv")
df = add_features(df[df["ok"] & df["printable"]].reset_index(drop=True))
print(f"{len(df)} printable designs")

# 1. model selection by 5-fold cross-validation on the training split
train, test = train_test_split(df, test_size=0.2, random_state=args.seed, stratify=df["kind"])
cv = cross_validate_all(train, args.seed)
cv.to_csv(res / "surrogate_cv.csv", index=False)
full = cv[cv["features"] == "raw+derived"]
best = full.loc[full.groupby("target")["cv_r2"].idxmax()].set_index("target")["model"].to_dict()
best_mae = full.loc[full.groupby("target")["cv_r2"].idxmax()].set_index("target")["cv_mae"].to_dict()
raw_best_r2 = cv[cv["features"] == "raw"].groupby("target")["cv_r2"].max().to_dict()
full_best_r2 = full.groupby("target")["cv_r2"].max().to_dict()

# 2. held-out test performance of the selected model per target
fitted, test_rows = {}, []
fig, axes = plt.subplots(1, len(TARGETS), figsize=(4 * len(TARGETS), 3.8))
for ax, (target, label) in zip(axes, TARGETS.items()):
    model = make_models(args.seed)[best[target]].fit(train[FEATURES], train[target])
    fitted[target] = model
    pred = model.predict(test[FEATURES])
    test_rows.append({"target": target, "model": best[target], "test_r2": r2_score(test[target], pred),
                      "test_mae": mean_absolute_error(test[target], pred), "test_mape_pct": mape(test[target], pred)})
    ax.scatter(test[target], pred, s=10, alpha=0.6, color="#5b1025")
    lo, hi = min(test[target].min(), pred.min()), max(test[target].max(), pred.max())
    ax.plot([lo, hi], [lo, hi], color="#888", lw=1)
    ax.set_title(f"{label}\n{best[target].replace('_', ' ')}, R² = {test_rows[-1]['test_r2']:.3f}", fontsize=9)
    ax.set_xlabel("measured on mesh", fontsize=8)
    ax.set_ylabel("predicted from parameters", fontsize=8)
fig.tight_layout()
fig.savefig(res / "fig_surrogate_pred_vs_actual.png", dpi=160)
test_df = pd.DataFrame(test_rows)
test_df.to_csv(res / "surrogate_test.csv", index=False)

# 3. inverse design: search candidates with the surrogates, confirm the best on real meshes
cand = sample_candidates(args.candidates, seed=args.seed + 1, min_bar=0.5)
t0 = time.perf_counter()
for target, model in fitted.items():
    cand["pred_" + target] = model.predict(cand[FEATURES])
search_s = time.perf_counter() - t0
# constraint margins equal to each model's cross-validated MAE, so picks are not right on the boundary
bar_margin, open_margin = best_mae["thick_min_mm"], best_mae["openings"]
ok = cand[(cand["pred_thick_min_mm"] >= args.min_bar + bar_margin) & (cand["pred_openings"] >= args.min_openings + open_margin)].copy()
ok["mass_err"] = (ok["pred_mass_sterling_silver_g"] - args.target_mass).abs()
picks = ok.sort_values("mass_err").groupby("kind").head(2).sort_values(["kind", "mass_err"])

jobs = [{"id": f"inverse_{i}", "obj": args.obj, "fit": False,
         "p": {k: (r[k].item() if hasattr(r[k], "item") else r[k]) for k in CATEGORICAL + RAW}}
        for i, (_, r) in enumerate(picks.iterrows())]
out = ROOT / "data" / "inverse_design"
real = measure(export(jobs, out), out)
real = real.set_index("id")
rows = []
for job, (_, r) in zip(jobs, picks.iterrows()):
    m = real.loc[job["id"]]
    rows.append({"id": job["id"], **job["p"],
                 "pred_mass_g": r["pred_mass_sterling_silver_g"], "real_mass_g": m["mass_sterling_silver_g"],
                 "pred_min_bar_mm": r["pred_thick_min_mm"], "real_min_bar_mm": m["thick_min_mm"],
                 "pred_openings": r["pred_openings"], "real_openings": m["openings"],
                 "printable": m["printable"]})
inv = pd.DataFrame(rows)
inv["mass_err_pct"] = 100 * (inv["real_mass_g"] - args.target_mass).abs() / args.target_mass
inv["pred_vs_real_mass_pct"] = 100 * (inv["pred_mass_g"] - inv["real_mass_g"]).abs() / inv["real_mass_g"]
inv["meets_constraints"] = (inv["real_min_bar_mm"] >= args.min_bar - 1e-6) & (inv["real_openings"] >= args.min_openings) & inv["printable"]
inv.to_csv(res / "inverse_design.csv", index=False)

per_design_ms = float((df["ms_total"] + df["ms_analysis"]).median())
per_candidate_ms = 1000 * search_s / args.candidates
summary = {
    "designs": int(len(df)),
    "best_models": best,
    "cv_r2_raw_vs_derived": {t: [round(raw_best_r2[t], 3), round(full_best_r2[t], 3)] for t in TARGETS},
    "constraint_margins": {"min_bar_mm": round(bar_margin, 3), "openings": round(open_margin, 2)},
    "test": test_df.set_index("target").round(4).to_dict("index"),
    "inverse_design": {
        "target_mass_g": args.target_mass, "min_bar_mm": args.min_bar, "min_openings": args.min_openings,
        "candidates_searched": args.candidates, "search_seconds": round(search_s, 3),
        "mean_abs_mass_error_pct": round(float(inv["mass_err_pct"].mean()), 2),
        "max_abs_mass_error_pct": round(float(inv["mass_err_pct"].max()), 2),
        "surrogate_vs_real_mass_error_pct": round(float(inv["pred_vs_real_mass_pct"].mean()), 2),
        "meet_all_constraints": f"{int(inv['meets_constraints'].sum())}/{len(inv)}",
    },
    "speed": {"real_mesh_plus_analysis_ms_median": round(per_design_ms, 1),
              "surrogate_ms_per_candidate": round(per_candidate_ms, 5),
              "speedup": round(per_design_ms / per_candidate_ms)},
}
(res / "surrogate_summary.json").write_text(json.dumps(summary, indent=2))
print(json.dumps(summary, indent=2))
print(inv.round(3).to_string(index=False))

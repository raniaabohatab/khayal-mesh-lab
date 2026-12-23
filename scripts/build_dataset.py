"""Generate N random pendant designs with Khayal, then validate and measure each mesh.

usage: python scripts/build_dataset.py --n 600 --seed 0
"""
import argparse
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from khayal_mesh.dataset import ROOT, export, measure, sample_designs  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--n", type=int, default=600)
ap.add_argument("--obj", default="pendant")
ap.add_argument("--seed", type=int, default=0)
ap.add_argument("--measure-only", action="store_true", help="re-measure meshes already exported")
args = ap.parse_args()

out = ROOT / "data" / f"{args.obj}_designs"
t0 = time.perf_counter()
if args.measure_only:
    import json
    import pandas as pd
    meta = pd.DataFrame([json.loads(l) for l in (out / "meta.jsonl").read_text().splitlines() if l])
else:
    meta = export(sample_designs(args.n, args.obj, args.seed), out)
t1 = time.perf_counter()
df = measure(meta, out)
t2 = time.perf_counter()
res = ROOT / "results"
res.mkdir(exist_ok=True)
df.to_csv(res / f"{args.obj}_dataset.csv", index=False)

ok = df[df["ok"]]
print(f"{len(ok)}/{len(df)} designs exported in {t1 - t0:.0f}s, measured in {t2 - t1:.0f}s")
print(f"printable: {ok['printable'].mean():.1%}   watertight: {ok['watertight'].mean():.1%}   "
      f"genus == openings: {ok['genus_matches_openings'].mean():.1%}")
print(f"triangles: {ok['triangles'].min()}-{ok['triangles'].max()}   "
      f"mesh time median {ok['ms_total'].median():.0f} ms, analysis median {ok['ms_analysis'].median():.0f} ms")

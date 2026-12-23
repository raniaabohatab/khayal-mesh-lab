"""Export one mesh per Khayal product template and run the full validation and analysis on each.

usage: python scripts/gallery_report.py
"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from khayal_mesh import analyze, load_mesh, open3d_checks, topology  # noqa: E402
from khayal_mesh.analyze import simplification_error  # noqa: E402
from khayal_mesh.dataset import ROOT, export  # noqa: E402
from khayal_mesh.io import to_open3d_legacy  # noqa: E402

# one representative pattern per template, taken from Khayal's own pattern library
GALLERY = [
    ("pendant", {"kind": "eightfold", "strokePct": 8, "theta": 67.5, "rotation": 0}),
    ("earring", {"kind": "sixfold", "strokePct": 9, "theta": 60, "rotation": 0}),
    ("ring", {"kind": "eightfold", "strokePct": 8, "theta": 67.5, "rotation": 0}),
    ("coaster", {"kind": "twelvefold", "strokePct": 6, "theta": 64, "rotation": 0}),
    ("grille", {"kind": "cross", "strokePct": 8, "theta": 62, "rotation": 0}),
    ("lamp", {"kind": "trellis", "strokePct": 7, "theta": 55, "rotation": 0}),
    ("custom", {"kind": "spindles", "strokePct": 14, "beadPct": 62, "theta": 60, "rotation": 0}),
]


def seam_report(mesh, pairs: np.ndarray) -> dict:
    """Where self-intersections sit, in cylindrical coordinates about the part's axis (y)."""
    if not len(pairs):
        return {"self_intersecting_pairs": 0}
    tri = np.unique(pairs.ravel())
    c = mesh.triangles_center[tri] - mesh.bounds.mean(axis=0)
    ang = np.degrees(np.arctan2(c[:, 2], c[:, 0]))
    return {"self_intersecting_pairs": int(len(pairs)), "self_intersection_angle_min": float(ang.min()),
            "self_intersection_angle_max": float(ang.max())}


out = ROOT / "data" / "gallery"
meta = export([{"id": obj, "obj": obj, "p": p} for obj, p in GALLERY], out)
rows = []
for rec in meta.to_dict("records"):
    mesh = load_mesh(out / f"{rec['id']}.stl")
    topo = topology(mesh)
    o3 = open3d_checks(mesh)
    pairs = np.asarray(to_open3d_legacy(mesh).get_self_intersecting_triangles())
    geo = analyze(mesh, n_samples=20000)
    simp = simplification_error(mesh, keep_ratio=0.5)
    rows.append({
        "template": rec["id"], "bend": rec["bend"], "kind": rec["kind"], "triangles": topo["faces"],
        "watertight": topo["watertight"], "winding_consistent": topo["winding_consistent"],
        "nonmanifold_edges": topo["nonmanifold_edges"], "o3d_edge_manifold": o3["o3d_edge_manifold"],
        "genus": topo["genus"], "khayal_openings": rec["openings"],
        "gauss_bonnet_error": topo["gauss_bonnet_error"], **seam_report(mesh, pairs),
        "stroke_mm": rec["stroke_mm"], "min_bar_rule_mm": rec["min_bar_rule"],
        "thick_min_mm": geo["thick_min_mm"],
        "volume_mm3": geo["volume_mm3"], "khayal_2d_volume_mm3": rec["mass_pla_g_2d"] * 1000 / 1.24,
        "mass_sterling_silver_g": geo["mass_sterling_silver_g"], "overhang_frac": geo["overhang_frac"],
        "decimate50_mean_err_mm": simp["mean_error_mm"], "decimate50_hausdorff_mm": simp["hausdorff_mm"],
        "decimate50_watertight": simp["watertight_after"], "mesh_ms": rec["ms_total"],
    })
df = pd.DataFrame(rows)
df["volume_vs_khayal_pct"] = 100 * (df["volume_mm3"] / df["khayal_2d_volume_mm3"] - 1)
res = ROOT / "results"
res.mkdir(exist_ok=True)
df.to_csv(res / "gallery.csv", index=False)

cols = ["template", "triangles", "watertight", "genus", "khayal_openings", "self_intersecting_pairs",
        "stroke_mm", "thick_min_mm", "volume_vs_khayal_pct", "mass_sterling_silver_g", "decimate50_mean_err_mm"]
(res / "gallery.md").write_text(df[cols].round(3).to_markdown(index=False) + "\n")
print(df[cols].round(3).to_string(index=False))
print(json.dumps({
    "all_watertight": bool(df["watertight"].all()),
    "genus_matches_openings": f"{int((df['genus'] == df['khayal_openings']).sum())}/{len(df)}",
    "max_gauss_bonnet_error": float(df["gauss_bonnet_error"].max()),
}, indent=2))

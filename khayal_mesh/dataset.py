"""Sample Khayal design parameters, export the meshes with Node, and measure them."""
from __future__ import annotations

import json
import subprocess
import time
from pathlib import Path

import numpy as np
import pandas as pd

from .analyze import analyze
from .io import load_mesh
from .validate import is_printable, topology

ROOT = Path(__file__).resolve().parents[1]
GENERATOR = ROOT / "generator" / "export.mjs"

KINDS = ["eightfold", "sixfold", "twelvefold", "cross", "trellis", "spindles"]
# angle ranges that give sensible stars for each family (Hankin contact angle, degrees)
THETA_RANGE = {
    "eightfold": (40, 75), "sixfold": (32, 70), "twelvefold": (55, 75),
    "cross": (55, 78), "trellis": (45, 65), "spindles": (60, 60),
}
PARAMS = ["spacing", "strokePct", "theta", "beadPct", "rotation"]


def sample_designs(n: int, obj: str = "pendant", seed: int = 0,
                   spacing=(5.0, 10.0), stroke=(6.0, 20.0)) -> list[dict]:
    rng = np.random.default_rng(seed)
    jobs = []
    for i in range(n):
        kind = KINDS[i % len(KINDS)]  # balanced across families
        lo, hi = THETA_RANGE[kind]
        p = {
            "kind": kind,
            "spacing": round(float(rng.uniform(*spacing)), 2),
            "strokePct": round(float(rng.uniform(*stroke)), 1),
            "theta": round(float(rng.uniform(lo, hi)), 1),
            "beadPct": round(float(rng.uniform(40, 80)), 1),
            "rotation": round(float(rng.uniform(0, 45)), 1),
        }
        jobs.append({"id": f"{obj}_{i:04d}", "obj": obj, "p": p})
    return jobs


def export(jobs: list[dict], out_dir: Path) -> pd.DataFrame:
    """Run the Node exporter on a batch of jobs and return its metadata."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    jobs_file = out_dir / "jobs.jsonl"
    jobs_file.write_text("".join(json.dumps(j) + "\n" for j in jobs))
    meta_file = out_dir / "meta.jsonl"
    if meta_file.exists():
        meta_file.unlink()
    subprocess.run(["node", str(GENERATOR), str(jobs_file), str(out_dir)], check=True,
                   cwd=GENERATOR.parent)
    return pd.DataFrame([json.loads(l) for l in meta_file.read_text().splitlines() if l])


def measure(meta: pd.DataFrame, stl_dir: Path, n_samples: int = 8000) -> pd.DataFrame:
    """Validate and analyze every exported mesh; one row per design."""
    rows = []
    for rec in meta.to_dict("records"):
        if not rec.get("ok"):
            rows.append({**rec})
            continue
        t0 = time.perf_counter()
        mesh = load_mesh(Path(stl_dir) / f"{rec['id']}.stl")
        topo = topology(mesh)
        geo = analyze(mesh, n_samples=n_samples)
        rows.append({**rec, **topo, **geo, "printable": is_printable(topo),
                     "genus_matches_openings": topo["genus"] == rec["openings"],
                     "ms_analysis": 1000 * (time.perf_counter() - t0)})
    return pd.DataFrame(rows)

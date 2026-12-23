"""Wall-thickness heatmaps of gallery meshes, for the README.

usage: python scripts/make_figures.py
"""
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from mpl_toolkits.mplot3d.art3d import Poly3DCollection  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from khayal_mesh import load_mesh  # noqa: E402
from khayal_mesh.dataset import ROOT  # noqa: E402
from khayal_mesh.io import raycasting_scene  # noqa: E402


def face_thickness(mesh) -> np.ndarray:
    """Inward ray from every face centre: thickness per face."""
    eps = 1e-4
    n = mesh.face_normals
    rays = np.hstack([mesh.triangles_center - eps * n, -n]).astype(np.float32)
    t = raycasting_scene(mesh).cast_rays(rays)["t_hit"].numpy() + eps
    return np.where(np.isfinite(t), t, np.nan)


def draw(ax, mesh, values, vmin, vmax, elev, azim, title):
    cmap = plt.get_cmap("magma_r")
    colors = cmap(np.clip((np.nan_to_num(values, nan=vmax) - vmin) / (vmax - vmin), 0, 1))
    pc = Poly3DCollection(mesh.triangles, facecolors=colors, edgecolor="none", linewidth=0)
    ax.add_collection3d(pc)
    lo, hi = mesh.bounds
    c, r = (lo + hi) / 2, (hi - lo).max() / 2
    ax.set_xlim(c[0] - r, c[0] + r); ax.set_ylim(c[1] - r, c[1] + r); ax.set_zlim(c[2] - r, c[2] + r)
    ax.view_init(elev=elev, azim=azim)
    ax.set_axis_off()
    ax.set_title(title, fontsize=10)


views = [("pendant", 70, -90, 0.5, 1.6), ("ring", 15, -60, 0.5, 1.8), ("lamp", 10, -70, 1.0, 2.6)]
fig = plt.figure(figsize=(13, 4.6))
for i, (name, elev, azim, vmin, vmax) in enumerate(views, 1):
    mesh = load_mesh(ROOT / "data" / "gallery" / f"{name}.stl")
    t = face_thickness(mesh)
    ax = fig.add_subplot(1, 3, i, projection="3d")
    draw(ax, mesh, t, vmin, vmax, elev, azim, f"{name}: {len(mesh.faces):,} triangles, genus {mesh.euler_number and (2 - mesh.euler_number) // 2}")
    sm = plt.cm.ScalarMappable(cmap="magma_r", norm=plt.Normalize(vmin, vmax))
    fig.colorbar(sm, ax=ax, shrink=0.55, pad=0.0, label="local wall thickness (mm)")
fig.tight_layout()
out = ROOT / "results" / "fig_thickness.png"
fig.savefig(out, dpi=170)
print(out)

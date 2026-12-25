"""Answer one question about an STL file: will this print?"""
from __future__ import annotations

import io
import math

import numpy as np
import trimesh

from khayal_mesh.analyze import DENSITY_G_CM3, wall_thickness
from khayal_mesh.io import to_open3d_legacy
from khayal_mesh.validate import topology

MAX_FACES = 500_000
MAX_FACES_FOR_CROSSINGS = 30_000  # comparing every pair of triangles gets slow after this
MIN_OVERLAP_MM = 0.01
SAMPLES = 20_000
MIN_FACING = 0.9  # only measure between nearly parallel surfaces, so a pointed tip isn't mistaken for a thin wall
MAX_POINTS = 1_500

# Thinnest wall each material usually allows, in mm. Print services differ, so people can change it.
# Silver and brass: Sculpteo. PLA and resin: Raise3D's wall thickness guide.
MIN_WALL_MM = {"pla": 1.0, "resin": 0.8, "brass": 0.8, "sterling_silver": 0.8}


class BadFile(ValueError):
    pass


def load_stl(data: bytes) -> trimesh.Trimesh:
    try:
        mesh = trimesh.load(io.BytesIO(data), file_type="stl", force="mesh", process=True)
    except Exception as e:  # trimesh raises many different errors on a damaged file
        raise BadFile("This doesn't look like a valid STL file.") from e
    if len(mesh.faces) == 0:
        raise BadFile("This STL file has no triangles in it.")
    if len(mesh.faces) > MAX_FACES:
        raise BadFile(f"This model has more than {MAX_FACES:,} triangles. Simplify it and try again.")
    if not np.isfinite(mesh.vertices).all():
        raise BadFile("This STL file has coordinates that aren't numbers.")
    if mesh.area <= 0:
        raise BadFile("Every triangle in this STL file is flat.")
    return mesh


def crosses_itself(mesh: trimesh.Trimesh) -> bool | None:
    """Whether any surfaces pass through each other. None means the model is too big to check.

    Open3D can miss a crossing where the edges of both surfaces line up exactly.
    """
    if len(mesh.faces) > MAX_FACES_FOR_CROSSINGS:
        return None
    pairs = np.asarray(to_open3d_legacy(mesh).get_self_intersecting_triangles())
    if len(pairs) == 0:
        return False
    if len(pairs) >= 10:  # two walls lying on top of each other overlap by almost nothing, but in many places
        return True
    # One or two shallow overlaps are only rounding in the file.
    a, b = pairs.T
    return bool((np.minimum(_depth(mesh, a, b), _depth(mesh, b, a)) > MIN_OVERLAP_MM).any())


def _depth(mesh: trimesh.Trimesh, a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """How far each triangle in `a` reaches through the plane of its partner in `b`, on its shallower side."""
    d = np.einsum("ijk,ik->ij", mesh.triangles[a] - mesh.triangles[b][:, :1], mesh.face_normals[b])
    return np.minimum(d.max(axis=1), -d.min(axis=1))


def check(data: bytes, material: str, min_wall_mm: float | None = None) -> dict:
    mesh = load_stl(data)
    limit = MIN_WALL_MM[material] if min_wall_mm is None else min_wall_mm
    topo = topology(mesh)
    closed = topo["watertight"] and topo["winding_consistent"]
    volume = abs(float(mesh.volume)) if closed else None  # an open surface has no real volume

    t, reliable, points, _ = wall_thickness(mesh, n_samples=SAMPLES, return_points=True, min_facing=MIN_FACING)
    t, points = t[reliable], points[reliable]
    # The 1st percentile, not the single thinnest reading, so one odd ray can't fail a good model.
    thinnest = float(np.percentile(t, 1)) if len(t) else None
    thin = points[t < limit - 0.005]
    crossing = crosses_itself(mesh)
    size = [float(x) for x in mesh.extents]

    problems, notes = [], []
    if topo["boundary_edges"]:
        problems.append(f"The surface has holes: {topo['boundary_edges']:,} edges are open. Printers need a closed shape.")
    if topo["nonmanifold_edges"]:
        problems.append(f"{topo['nonmanifold_edges']:,} edges are shared by more than two triangles, so inside and outside are unclear.")
    if not topo["winding_consistent"]:
        problems.append("Some triangles face the wrong way.")
    too_thin = thinnest is not None and thinnest < limit - 0.005
    if too_thin:
        problems.append(f"Some walls are about {thinnest:.2f} mm thick. The minimum you set is {limit:g} mm.")
    if crossing:
        problems.append("Some surfaces pass through each other. Many slicers repair this, but some print services refuse it.")
    if crossing is None:
        notes.append("This model is too detailed to check for surfaces that pass through each other. Your slicer can check that.")
    if thinnest is None:
        notes.append("Wall thickness couldn't be measured on this shape.")
    if topo["bodies"] > 1:
        notes.append(f"The file has {topo['bodies']} separate pieces.")
    if max(size) < 2 or max(size) > 1000:
        notes.append("STL files don't store units. This assumes millimetres, so check that the size looks right.")

    return {
        # "partial": nothing wrong was found, but one of the checks couldn't run
        "verdict": "fix" if problems else "partial" if crossing is None or thinnest is None else "ready",
        "problems": problems,
        "notes": notes,
        "size_mm": [round(x, 2) for x in size],
        "volume_cm3": None if volume is None else round(volume / 1000, 4),
        "weight_g": None if volume is None else round(volume * DENSITY_G_CM3[material] / 1000, 2),
        "thinnest_mm": None if thinnest is None else round(thinnest, 3),
        "min_wall_mm": limit,
        "triangles": len(mesh.faces),
        "thin_points": np.round(thin[:: math.ceil(len(thin) / MAX_POINTS)], 3).tolist() if too_thin else [],
    }

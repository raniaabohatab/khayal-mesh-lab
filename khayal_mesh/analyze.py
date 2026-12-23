"""Geometric analysis: volume and mass, wall thickness, overhangs, simplification error."""
from __future__ import annotations

import numpy as np
import trimesh

from .io import raycasting_scene, to_open3d_legacy

# g/cm^3 (equivalently mg/mm^3)
DENSITY_G_CM3 = {
    "pla": 1.24,
    "resin": 1.18,
    "brass": 8.53,
    "sterling_silver": 10.36,
}


def mass_by_material(volume_mm3: float) -> dict:
    return {f"mass_{k}_g": volume_mm3 * rho / 1000.0 for k, rho in DENSITY_G_CM3.items()}


def wall_thickness(mesh: trimesh.Trimesh, n_samples: int = 20000, seed: int = 0,
                   return_points: bool = False, min_facing: float = 0.5):
    """Local wall thickness by inward ray casting (Open3D RaycastingScene, Embree).

    Sample points uniformly by area, start each ray a hair inside the surface and cast
    it along the inward normal: the distance to the first hit is the local thickness.
    On a flat lattice plate, rays from the top and bottom measure plate thickness and
    rays from the side walls measure bar width, so the low tail of the distribution is
    the thinnest bar, the number a printer cares about.

    Rays that leave the part through a wall they meet at a grazing angle (near a convex
    edge or a curved rim) report a short distance that is not a real wall. Hits whose
    surface faces the ray less than `min_facing` (|cos| of the angle) are marked unreliable.
    Returns thickness for reliable hits, or (t, reliable, points, face_idx) if return_points.
    """
    points, face_idx = trimesh.sample.sample_surface(mesh, n_samples, seed=seed)
    normals = mesh.face_normals[face_idx]
    eps = 1e-4
    origins = points - eps * normals
    rays = np.hstack([origins, -normals]).astype(np.float32)
    ans = raycasting_scene(mesh).cast_rays(rays)
    t = ans["t_hit"].numpy() + eps
    hit_normals = ans["primitive_normals"].numpy()
    facing = np.abs((hit_normals * normals).sum(axis=1))
    reliable = np.isfinite(t) & (facing >= min_facing)
    if return_points:
        return t, reliable, points, face_idx
    return t[reliable]


def overhang_fraction(mesh: trimesh.Trimesh, max_angle_deg: float = 45.0) -> float:
    """Share of surface area that faces down steeper than max_angle, printed as oriented.

    Faces resting on the build plate (lowest z) are excluded: they are supported by the bed.
    """
    n = mesh.face_normals
    down = n[:, 2] < -np.cos(np.radians(max_angle_deg))
    z0 = mesh.bounds[0, 2]
    on_bed = np.all(np.abs(mesh.vertices[mesh.faces][:, :, 2] - z0) < 1e-3, axis=1)
    area = mesh.area_faces
    return float(area[down & ~on_bed].sum() / area.sum())


def simplification_error(mesh: trimesh.Trimesh, keep_ratio: float = 0.5,
                         n_samples: int = 20000, seed: int = 0) -> dict:
    """Quadric-error decimation (Open3D) and the geometric error it introduces.

    Error is the symmetric surface distance between original and simplified meshes,
    measured from area-uniform samples on each with Open3D's distance queries.
    """
    import open3d as o3d

    legacy = to_open3d_legacy(mesh)
    target = max(4, int(len(mesh.faces) * keep_ratio))
    simp = legacy.simplify_quadric_decimation(target_number_of_triangles=target)
    simp_tm = trimesh.Trimesh(np.asarray(simp.vertices), np.asarray(simp.triangles), process=True)

    def one_way(a: trimesh.Trimesh, b: trimesh.Trimesh) -> np.ndarray:
        pts, _ = trimesh.sample.sample_surface(a, n_samples, seed=seed)
        scene = raycasting_scene(b)
        return scene.compute_distance(o3d.core.Tensor(pts.astype(np.float32))).numpy()

    d1, d2 = one_way(mesh, simp_tm), one_way(simp_tm, mesh)
    d = np.concatenate([d1, d2])
    return {
        "keep_ratio": keep_ratio,
        "faces_before": int(len(mesh.faces)),
        "faces_after": int(len(simp_tm.faces)),
        "mean_error_mm": float(d.mean()),
        "p99_error_mm": float(np.percentile(d, 99)),
        "hausdorff_mm": float(max(d1.max(), d2.max())),
        "watertight_after": bool(simp_tm.is_watertight),
        "volume_change_pct": float(100 * (simp_tm.volume - mesh.volume) / mesh.volume),
    }


def analyze(mesh: trimesh.Trimesh, n_samples: int = 20000, seed: int = 0) -> dict:
    t = wall_thickness(mesh, n_samples=n_samples, seed=seed)
    ext = mesh.extents
    out = {
        "volume_mm3": float(mesh.volume),
        "area_mm2": float(mesh.area),
        "size_x_mm": float(ext[0]), "size_y_mm": float(ext[1]), "size_z_mm": float(ext[2]),
        "thick_min_mm": float(np.percentile(t, 1)),  # robust minimum: 1st percentile of reliable hits
        "thick_p1_mm": float(np.percentile(t, 1)),
        "thick_p5_mm": float(np.percentile(t, 5)),
        "thick_median_mm": float(np.median(t)),
        "ray_hit_rate": float(len(t) / n_samples),
        "overhang_frac": overhang_fraction(mesh),
    }
    out.update(mass_by_material(out["volume_mm3"]))
    return out

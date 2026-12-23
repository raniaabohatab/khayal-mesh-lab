"""Loading STL files and converting between trimesh and Open3D."""
from __future__ import annotations

from pathlib import Path

import numpy as np
import open3d as o3d
import trimesh


def load_mesh(path: str | Path) -> trimesh.Trimesh:
    """Load an STL as a single indexed mesh.

    STL stores every triangle with its own three corners, so the same vertex appears
    once per face that touches it. `process=True` welds those copies together, which
    is what turns triangle soup into a mesh whose topology (edges, holes, genus) we can
    reason about.
    """
    mesh = trimesh.load(Path(path), force="mesh", process=True)
    if not isinstance(mesh, trimesh.Trimesh):
        raise ValueError(f"{path} did not load as a single triangle mesh")
    return mesh


def to_open3d_legacy(mesh: trimesh.Trimesh) -> o3d.geometry.TriangleMesh:
    """Legacy Open3D mesh: used for manifold checks, clustering and quadric decimation."""
    out = o3d.geometry.TriangleMesh(
        o3d.utility.Vector3dVector(np.asarray(mesh.vertices, dtype=np.float64)),
        o3d.utility.Vector3iVector(np.asarray(mesh.faces, dtype=np.int32)),
    )
    out.compute_triangle_normals()
    return out


def to_open3d_tensor(mesh: trimesh.Trimesh) -> o3d.t.geometry.TriangleMesh:
    """Tensor Open3D mesh: used for fast Embree ray casting and distance queries."""
    out = o3d.t.geometry.TriangleMesh()
    out.vertex.positions = o3d.core.Tensor(np.asarray(mesh.vertices, dtype=np.float32))
    out.triangle.indices = o3d.core.Tensor(np.asarray(mesh.faces, dtype=np.int32))
    return out


def raycasting_scene(mesh: trimesh.Trimesh) -> o3d.t.geometry.RaycastingScene:
    scene = o3d.t.geometry.RaycastingScene()
    scene.add_triangles(to_open3d_tensor(mesh))
    return scene

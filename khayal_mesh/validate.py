"""Mesh validity and topology checks.

A mesh is ready to 3D print when it is a closed, consistently oriented 2-manifold:
every edge is shared by exactly two faces, the faces all wind the same way, and the
surface encloses a positive volume. For a closed surface, the Euler characteristic
chi = V - E + F relates to the number of handles (genus g) by chi = 2 * (bodies - g).
A flat lattice plate with k openings is a solid with k tunnels, so its genus is k:
counting genus on the mesh is an independent check on the openings the 2D design
step reports.
"""
from __future__ import annotations

import math

import numpy as np
import trimesh

from .io import to_open3d_legacy


def edge_face_counts(mesh: trimesh.Trimesh) -> np.ndarray:
    """How many faces use each unique edge (2 everywhere on a closed manifold)."""
    _, counts = np.unique(mesh.edges_sorted, axis=0, return_counts=True)
    return counts


def topology(mesh: trimesh.Trimesh) -> dict:
    counts = edge_face_counts(mesh)
    bodies = int(mesh.body_count)
    chi = int(mesh.euler_number)
    # Gauss-Bonnet: the angle defects of a closed mesh sum to exactly 2*pi*chi,
    # a numerical check that the welded vertex graph is a single consistent surface.
    gauss_bonnet_error = float(abs(mesh.vertex_defects.sum() - 2 * math.pi * chi))
    areas = mesh.area_faces
    return {
        "vertices": int(len(mesh.vertices)),
        "faces": int(len(mesh.faces)),
        "edges": int(len(counts)),
        "boundary_edges": int((counts == 1).sum()),
        "nonmanifold_edges": int((counts > 2).sum()),
        "degenerate_faces": int((areas < 1e-10).sum()),
        "watertight": bool(mesh.is_watertight),
        "winding_consistent": bool(mesh.is_winding_consistent),
        "positive_volume": bool(mesh.is_volume and mesh.volume > 0),
        "euler_characteristic": chi,
        "bodies": bodies,
        "genus": (2 * bodies - chi) // 2 if mesh.is_watertight else None,
        "gauss_bonnet_error": gauss_bonnet_error,
    }


def open3d_checks(mesh: trimesh.Trimesh, self_intersection: bool = False) -> dict:
    """The same questions asked through Open3D, as a cross-check on trimesh."""
    m = to_open3d_legacy(mesh)
    clusters, _, _ = m.cluster_connected_triangles()
    out = {
        "o3d_edge_manifold": bool(m.is_edge_manifold(allow_boundary_edges=False)),
        "o3d_vertex_manifold": bool(m.is_vertex_manifold()),
        "o3d_watertight": bool(m.is_watertight()),
        "o3d_components": int(len(np.unique(np.asarray(clusters)))),
    }
    if self_intersection:
        out["o3d_self_intersecting"] = bool(m.is_self_intersecting())
    return out


def is_printable(topo: dict) -> bool:
    return (topo["watertight"] and topo["winding_consistent"] and topo["positive_volume"]
            and topo["nonmanifold_edges"] == 0 and topo["degenerate_faces"] == 0)

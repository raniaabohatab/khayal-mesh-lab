import math
import shutil
import sys
from pathlib import Path

import numpy as np
import pytest
import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from khayal_mesh import mass_by_material, topology, wall_thickness  # noqa: E402
from khayal_mesh.analyze import simplification_error  # noqa: E402
from khayal_mesh.dataset import export  # noqa: E402
from khayal_mesh.io import load_mesh  # noqa: E402
from khayal_mesh.validate import is_printable  # noqa: E402


def test_genus_of_primitives():
    assert topology(trimesh.creation.box((10, 10, 2)))["genus"] == 0
    assert topology(trimesh.creation.icosphere(subdivisions=3))["genus"] == 0
    assert topology(trimesh.creation.torus(10, 3))["genus"] == 1
    plate_with_two_holes = trimesh.creation.box((30, 10, 2)).difference(
        trimesh.util.concatenate([trimesh.creation.cylinder(2, 5).apply_translation(t)
                                  for t in ([-7, 0, 0], [7, 0, 0])]))
    assert topology(plate_with_two_holes)["genus"] == 2


def test_gauss_bonnet_holds():
    topo = topology(trimesh.creation.torus(10, 3))
    assert topo["euler_characteristic"] == 0
    assert topo["gauss_bonnet_error"] < 1e-8


def test_open_mesh_is_not_printable():
    box = trimesh.creation.box((10, 10, 2))
    box.update_faces(np.arange(len(box.faces)) != 0)  # knock out one triangle
    topo = topology(box)
    assert not topo["watertight"] and topo["boundary_edges"] == 3
    assert not is_printable(topo)


def test_wall_thickness_of_a_plate():
    t = wall_thickness(trimesh.creation.box((40, 40, 2)), n_samples=4000)
    assert np.percentile(t, 5) == pytest.approx(2.0, abs=1e-3)  # top/bottom rays dominate
    assert t.max() == pytest.approx(40.0, abs=1e-3)              # side walls see across the plate


def test_mass_conversion():
    m = mass_by_material(1000.0)  # 1 cm^3
    assert m["mass_sterling_silver_g"] == pytest.approx(10.36)
    assert m["mass_pla_g"] == pytest.approx(1.24)


def test_decimation_error_is_small_on_a_sphere():
    s = simplification_error(trimesh.creation.icosphere(subdivisions=4, radius=10), keep_ratio=0.5)
    assert s["faces_after"] <= s["faces_before"] // 2 + 2
    assert s["mean_error_mm"] < 0.05


@pytest.mark.skipif(shutil.which("node") is None, reason="needs Node to run the Khayal kernel")
def test_khayal_pendant_end_to_end(tmp_path):
    job = {"id": "p", "obj": "pendant", "p": {"kind": "eightfold", "strokePct": 8, "theta": 67.5, "rotation": 0}}
    meta = export([job], tmp_path).iloc[0]
    mesh = load_mesh(tmp_path / "p.stl")
    topo = topology(mesh)
    assert is_printable(topo)
    assert topo["genus"] == meta["openings"]       # mesh topology agrees with the 2D design step
    assert math.isclose(mesh.volume, meta["mass_pla_g_2d"] * 1000 / 1.24, rel_tol=1e-3)

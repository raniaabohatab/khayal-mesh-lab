import json
import shutil
import subprocess
import sys

import numpy as np
import pytest
import trimesh

from checker.api import MAX_BYTES, respond
from checker.check import check
from checker.errors import BadFile
from checker.local import MemoryStore
from khayal_mesh.dataset import export


def stl(mesh) -> bytes:
    return mesh.export(file_type="stl")


def box(*size):
    return trimesh.creation.box(size).subdivide()


def test_a_solid_box_is_ready():
    r = check(stl(box(20, 20, 2)), "sterling_silver")
    assert r["verdict"] == "ready" and not r["problems"] and not r["thin_points"]
    assert r["thinnest_mm"] == pytest.approx(2, abs=0.01)
    assert r["volume_cm3"] == pytest.approx(0.8)
    assert r["weight_g"] == pytest.approx(0.8 * 10.36, abs=0.01)


def test_thin_walls_are_found_where_they_are():
    # a thick block with a 0.5 mm plate standing beside it
    plate = box(10, 0.5, 10).apply_translation([0, 20, 0])
    r = check(stl(trimesh.util.concatenate([box(10, 10, 10), plate])), "resin")
    assert r["verdict"] == "fix" and r["thinnest_mm"] == pytest.approx(0.5, abs=0.01)
    assert min(p[1] for p in r["thin_points"]) > 19
    assert any("2 separate pieces" in n for n in r["notes"])


def test_a_pointed_corner_is_not_a_thin_wall():
    wedge = trimesh.creation.extrude_triangulation(np.array([[0, 0], [20, 0], [0, 20]]), np.array([[0, 1, 2]]), 5)
    r = check(stl(wedge), "resin")
    assert r["verdict"] == "ready" and r["thinnest_mm"] == pytest.approx(5, abs=0.01)


def test_the_minimum_wall_can_be_changed():
    data = stl(box(20, 20, 0.9))
    assert check(data, "resin")["verdict"] == "ready"
    assert check(data, "pla")["verdict"] == "fix"
    assert check(data, "pla", 0.9)["verdict"] == "ready"


def test_a_hole_is_found_and_no_weight_is_made_up():
    m = box(10, 10, 10)
    m.update_faces(np.arange(len(m.faces)) != 0)
    r = check(stl(m), "pla")
    assert r["verdict"] == "fix" and "3 edges are open" in r["problems"][0]
    assert r["volume_cm3"] is None and r["weight_g"] is None


def test_surfaces_that_cross_are_found():
    r = check(stl(trimesh.util.concatenate([box(10, 10, 10), box(10, 10, 10).apply_translation([4.3, 4.7, 4.1])])), "pla")
    assert any("pass through each other" in p for p in r["problems"])


@pytest.mark.skipif(shutil.which("node") is None, reason="needs Node to run the Khayal kernel")
def test_khayals_ring_seam_is_found_and_the_grille_is_clean(tmp_path):
    p = {"kind": "eightfold", "strokePct": 8, "theta": 67.5, "rotation": 0}
    export([{"id": o, "obj": o, "p": p} for o in ("ring", "grille")], tmp_path)
    crossing = {o: any("pass through" in x for x in check((tmp_path / f"{o}.stl").read_bytes(), "pla")["problems"]) for o in ("ring", "grille")}
    assert crossing == {"ring": True, "grille": False}


def test_a_skipped_check_is_not_called_ready():
    r = check(stl(trimesh.creation.icosphere(subdivisions=6, radius=20)), "pla")
    assert r["verdict"] == "partial" and "too detailed" in r["notes"][0]


def test_an_inside_out_box_still_has_a_weight():
    m = box(10, 10, 10)
    m.invert()
    assert check(stl(m), "pla")["weight_g"] == pytest.approx(1.24)


@pytest.mark.parametrize("data", [b"", b"hello", b"\0" * 84, b"solid x\nendsolid x\n", b"\x89PNG" + b"1" * 300])
def test_files_that_are_not_stl_are_refused(data):
    with pytest.raises(BadFile):
        check(data, "pla")


def call(store, path, body, method="POST"):
    status, _, out = respond(store, method, path, body if isinstance(body, str) else json.dumps(body))
    return status, json.loads(out)


def test_upload_then_check():
    store, data = MemoryStore(), stl(box(20, 20, 2))
    status, up = call(store, "/uploads", {"size": len(data)})
    assert status == 200
    store.files[up["key"]] = data
    status, r = call(store, "/checks", {"key": up["key"], "material": "brass"})
    assert status == 200 and r["verdict"] == "ready"


@pytest.mark.parametrize("path,body", [
    ("/uploads", {"size": MAX_BYTES + 1}), ("/uploads", {}), ("/uploads", {"size": "9"}), ("/uploads", "nope"), ("/uploads", "[]"),
    ("/checks", {"key": "../../etc/passwd", "material": "pla"}), ("/checks", {"key": "uploads/" + "0" * 32 + ".stl", "material": "pla"}),
    ("/checks", {"key": "uploads/" + "0" * 32 + ".stl", "material": "gold"}),
    ("/checks", {"key": "uploads/" + "0" * 32 + ".stl", "material": "pla", "min_wall_mm": -1}),
])
def test_bad_requests_get_a_clear_answer(path, body):
    status, out = call(MemoryStore(), path, body)
    assert status == 400 and out["error"]


def test_the_page_loads_without_the_3d_library():
    code = "import sys, checker.api as a; a.respond(None, 'GET', '/', None); a.start_upload(type('S', (), {'upload_form': lambda *x: {}})(), {'size': 5}); sys.exit('open3d' in sys.modules)"
    assert subprocess.run([sys.executable, "-c", code]).returncode == 0


def test_page_and_unknown_route():
    status, kind, page = respond(MemoryStore(), "GET", "/", None)
    assert status == 200 and kind.startswith("text/html") and '"sterling_silver"' in page
    assert respond(MemoryStore(), "GET", "/nope", None)[0] == 404

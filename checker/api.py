"""The routes, kept apart from AWS so they also run on a laptop (see local.py).

GET  /         the web page
GET  /warm     load the 3D library, so the first check is quick
POST /uploads  where to send the file: {"size": bytes} -> {"key", "url", "fields"}
POST /checks   check it: {"key", "material", "min_wall_mm"} -> the report
"""
from __future__ import annotations

import json
import math
import re
import uuid
from pathlib import Path

from khayal_mesh.materials import DENSITY_G_CM3, MIN_WALL_MM

from .errors import BadFile, BadRequest

MAX_BYTES = 25 * 1024 * 1024  # 500,000 triangles in a binary STL
PAGE = Path(__file__).with_name("web") / "index.html"
KEY = re.compile(r"uploads/[0-9a-f]{32}\.stl")


def number(value, name: str, lo: float, hi: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not lo <= value <= hi:
        raise BadRequest(f"{name} must be a number from {lo:g} to {hi:g}")
    return value


def start_upload(store, body: dict) -> dict:
    if number(body.get("size"), "size", 1, float(2**40)) > MAX_BYTES:
        raise BadRequest(f"The file is too big. The limit is {MAX_BYTES // 2**20} MB.")
    key = f"uploads/{uuid.uuid4().hex}.stl"
    return {"key": key, **store.upload_form(key, MAX_BYTES)}


def run_check(store, body: dict) -> dict:
    key, material, wall = body.get("key"), body.get("material"), body.get("min_wall_mm")
    if not isinstance(key, str) or not KEY.fullmatch(key):
        raise BadRequest("Upload a file first.")
    if material not in MIN_WALL_MM:
        raise BadRequest(f"material must be one of {', '.join(MIN_WALL_MM)}")
    if wall is not None:
        wall = float(number(wall, "min_wall_mm", 0.1, 20))
    data = store.read(key)
    if data is None:
        raise BadRequest("That upload has expired. Choose the file again.")
    from .check import check  # Open3D takes seconds to load, so only load it when there's a file to check
    return check(data, material, wall)


def respond(store, method: str, path: str, raw: str | None) -> tuple[int, str, str]:
    """Returns (status, content type, body)."""
    def as_json(status: int, body: dict):
        return status, "application/json", json.dumps(body)

    if (method, path) == ("GET", "/"):
        materials = {k: {"min_wall_mm": v, "density": DENSITY_G_CM3[k]} for k, v in MIN_WALL_MM.items()}
        return 200, "text/html; charset=utf-8", PAGE.read_text("utf-8").replace("{/*materials*/}", json.dumps(materials))
    if (method, path) == ("GET", "/warm"):
        from . import check  # noqa: F401
        return as_json(200, {"ready": True})
    route = {("POST", "/uploads"): start_upload, ("POST", "/checks"): run_check}.get((method, path))
    if route is None:
        return as_json(404, {"error": "Not found."})
    try:
        body = json.loads(raw or "{}")
    except ValueError:
        return as_json(400, {"error": "The request must be JSON."})
    if not isinstance(body, dict):
        return as_json(400, {"error": "The request must be a JSON object."})
    try:
        return as_json(200, route(store, body))
    except (BadRequest, BadFile) as e:
        return as_json(400, {"error": str(e)})

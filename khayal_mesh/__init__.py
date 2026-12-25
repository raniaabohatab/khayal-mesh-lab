"""khayal_mesh: validate, analyze and learn from the 3D-printable lattice meshes Khayal generates."""
from importlib import import_module

# Loaded on first use: Open3D is slow to start, and not everything needs it.
_WHERE = {
    "load_mesh": "io", "to_open3d_legacy": "io", "to_open3d_tensor": "io",
    "topology": "validate", "open3d_checks": "validate",
    "analyze": "analyze", "wall_thickness": "analyze", "mass_by_material": "analyze", "DENSITY_G_CM3": "materials",
}
__all__ = list(_WHERE)


def __getattr__(name):
    if name not in _WHERE:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    return getattr(import_module(f".{_WHERE[name]}", __name__), name)

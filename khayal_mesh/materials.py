"""Facts about materials, kept apart from the 3D libraries so they load instantly."""

# g/cm^3 (equivalently mg/mm^3)
DENSITY_G_CM3 = {
    "pla": 1.24,
    "resin": 1.18,
    "brass": 8.53,
    "sterling_silver": 10.36,
}

# Thinnest wall each material usually allows, in mm. Print services differ, so people can change it.
# Silver and brass: Sculpteo. PLA and resin: Raise3D's wall thickness guide.
MIN_WALL_MM = {"pla": 1.0, "resin": 0.8, "brass": 0.8, "sterling_silver": 0.8}

"""The shop floor: a small shop with a counter, shelves and a doorway to a
back room, lit by an afternoon sky and a sun through the side window.

`scene assets shop-floor` runs this in headless Blender, bakes the light into
lightmaps and writes ../assets/. Coordinates are the 3D runtime's (metres,
+Y up, the open front of the shop toward +Z, where the camera stands). The
moving parts (the parcel, the tags) are not here: scene.ts adds them in code.

Anchors for scene.ts: `counter` (the free spot on the counter top) and
`shelf` (the free place on a shelf by the right wall).
"""
import random

from bake import add_sky, add_sun
from common import box, cylinder, empty, join, mat, plane

# Materials, made once by name.
OAK = mat("oak", "#a27a55", rough=0.45)
BIRCH = mat("birch", "#d8c29a", rough=0.6)
FLOOR = mat("floor", "#c4b29a", rough=0.55)
WALL = mat("wall", "#ece6dc", rough=0.9)
TRIM = mat("trim", "#cfc6b8", rough=0.7)
CEILING = mat("ceiling", "#f2efe9", rough=0.95)
GREEN = mat("counter", "#35524a", rough=0.5)
SLAT = mat("slat", "#416358", rough=0.5)
DARK = mat("dark", "#25292d", rough=0.4, metal=0.3)
RUG = mat("rug", "#9c5f48", rough=1.0)
LAMP = mat("lamp", "#fff3e0", emit="#ffd7a1", strength=14.0)
PANEL = mat("panel", "#ffffff", emit="#eef2ff", strength=8.0)
DISPLAY = mat("display", "#bfe3d6", emit="#bfe3d6", strength=0.6)
CARDBOARD = [mat(f"cardboard{i}", c, rough=0.85) for i, c in enumerate(["#c49b6c", "#b48a5e", "#d2b086", "#a98257"])]
PRODUCTS = [mat(f"product{i}", c, rough=0.5) for i, c in enumerate(["#4f7f86", "#c46a4a", "#efe6d2", "#6b6f9e"])]


def slab(name, xs, ys, zs, material, bevel=0.0):
    """A box filling x0..x1, y0..y1, z0..z1 (layout metres)."""
    (x0, x1), (y0, y1), (z0, z1) = xs, ys, zs
    return box(name, (x1 - x0, y1 - y0, z1 - z0), ((x0 + x1) / 2, y0, (z0 + z1) / 2), material, bevel=bevel)


def shelf_unit(name, origin, facing, rng, gap=None):
    """A shelf unit 1.4 m wide with its back to a wall, boxes on its boards.

    `origin` is (x, z) of the middle of its back; `facing` is "+Z" (against
    the back wall) or "-X" (against the right wall). `gap` leaves a board
    free: (board index, u0, u1) along the unit's width. Returns its parts.
    """
    ox, oz = origin

    def part(n, us, ys, vs, material, bevel=0.0):
        # u runs along the unit's width, v out from the wall.
        if facing == "+Z":
            return slab(n, (ox + us[0], ox + us[1]), ys, (oz + vs[0], oz + vs[1]), material, bevel)
        return slab(n, (ox - vs[1], ox - vs[0]), ys, (oz + us[0], oz + us[1]), material, bevel)

    parts = [part(f"{name}_back", (-0.7, 0.7), (0, 2.2), (0, 0.015), TRIM)]
    parts += [part(f"{name}_side{i}", (u, u + 0.03), (0, 2.2), (0, 0.48), BIRCH, 0.004) for i, u in enumerate((-0.7, 0.67))]
    boards = [0.08, 0.62, 1.16, 1.70, 2.17]
    for i, y in enumerate(boards):
        parts.append(part(f"{name}_board{i}", (-0.67, 0.67), (y, y + 0.03), (0.015, 0.48), BIRCH, 0.004))
    for level, y in enumerate(boards[:-1]):
        u = -0.63
        while True:
            w = rng.uniform(0.18, 0.4)
            if gap and gap[0] == level and u + w > gap[1] and u < gap[2]:
                u = gap[2] + 0.03
                continue
            if u + w > 0.63:
                break
            h = rng.uniform(0.16, 0.42)
            d = rng.uniform(0.25, 0.4)
            colour = rng.choice(PRODUCTS) if rng.random() < 0.3 else rng.choice(CARDBOARD)
            parts.append(part(f"{name}_box", (u, u + w), (y + 0.03, y + 0.03 + h), (0.46 - d, 0.46), colour, 0.006))
            u += w + rng.uniform(0.02, 0.06)
    return parts


def room(w, d, h):
    """Floor, walls and ceiling of the shop and the back room, the window frame and trims."""
    t = 0.2
    door = (1.9, 2.9)  # the doorway in the back wall, x from .. to
    window = (-1.6, 1.4, 0.8, 2.5)  # in the left wall: z from .. to, y from .. to
    back = -d - t - 2.8  # the back room's back wall
    wz0, wz1, wy0, wy1 = window
    parts = [
        # Floor and ceiling are planes (a slab's underside would only take lightmap
        # space), reaching under the walls so no light leaks along the edges.
        plane("floor", 2 * (w + t), 2 * d + 1 + t, (0, 0, 0.5 - t / 2), FLOOR, facing="+Y"),
        plane("floor_back", w - 0.4 + t, -d - back, (w / 2 + 0.2 + t / 2, 0, (back - d) / 2 - t), FLOOR, facing="+Y"),
        plane("ceiling", 2 * (w + t), 2 * d + t, (0, h, -t / 2), CEILING, facing="-Y"),
        plane("ceiling_back", w - 0.4 + t, -d - back, (w / 2 + 0.2 + t / 2, h, (back - d) / 2 - t), CEILING, facing="-Y"),
        # Back wall with the doorway.
        slab("wall_back_l", (-w - t, door[0]), (0, h), (-d - t, -d), WALL),
        slab("wall_back_r", (door[1], w + t), (0, h), (-d - t, -d), WALL),
        slab("wall_back_top", door, (2.2, h), (-d - t, -d), WALL),
        # Left wall with the window.
        slab("wall_left_back", (-w - t, -w), (0, h), (-d - t, wz0), WALL),
        slab("wall_left_front", (-w - t, -w), (0, h), (wz1, d), WALL),
        slab("wall_left_sill", (-w - t, -w), (0, wy0), (wz0, wz1), WALL),
        slab("wall_left_top", (-w - t, -w), (wy1, h), (wz0, wz1), WALL),
        slab("wall_right", (w, w + t), (0, h), (back - t, d), WALL),
        # The back room.
        slab("back_room_left", (0.4, 0.6), (0, h), (back, -d - t), WALL),
        slab("back_room_back", (0.4, w + t), (0, h), (back - t, back), WALL),
        # Window frame: four sides, a mullion and a transom.
        slab("frame_bottom", (-w - 0.14, -w - 0.06), (wy0, wy0 + 0.06), (wz0, wz1), DARK),
        slab("frame_top", (-w - 0.14, -w - 0.06), (wy1 - 0.06, wy1), (wz0, wz1), DARK),
        slab("frame_back", (-w - 0.14, -w - 0.06), (wy0, wy1), (wz0, wz0 + 0.06), DARK),
        slab("frame_front", (-w - 0.14, -w - 0.06), (wy0, wy1), (wz1 - 0.06, wz1), DARK),
        slab("mullion", (-w - 0.13, -w - 0.07), (wy0, wy1), (-0.13, -0.07), DARK),
        slab("transom", (-w - 0.13, -w - 0.07), (1.92, 1.97), (wz0, wz1), DARK),
        # Door frame and skirting.
        slab("jamb_l", (door[0] - 0.08, door[0]), (0, 2.28), (-d, -d + 0.03), TRIM),
        slab("jamb_r", (door[1], door[1] + 0.08), (0, 2.28), (-d, -d + 0.03), TRIM),
        slab("door_head", (door[0] - 0.08, door[1] + 0.08), (2.2, 2.28), (-d, -d + 0.03), TRIM),
        slab("skirt_back_l", (-w, door[0] - 0.08), (0, 0.09), (-d, -d + 0.02), TRIM),
        slab("skirt_back_r", (door[1] + 0.08, w), (0, 0.09), (-d, -d + 0.02), TRIM),
        slab("skirt_left", (-w, -w + 0.02), (0, 0.09), (-d, d), TRIM),
        slab("skirt_right", (w - 0.02, w), (0, 0.09), (-d, d), TRIM),
        # A clock between the shelves and the doorway, at three o'clock.
        cylinder("clock_rim", 0.24, 0.04, (1.2, 2.3, -d), DARK, segments=48, axis="Z"),
        cylinder("clock_face", 0.215, 0.045, (1.2, 2.3, -d), CEILING, segments=48, axis="Z"),
        slab("clock_minute", (1.19, 1.21), (2.3, 2.47), (-d + 0.045, -d + 0.055), DARK),
        slab("clock_hour", (1.2, 1.32), (2.29, 2.31), (-d + 0.045, -d + 0.055), DARK),
    ]
    return parts


def counter(cx, cz):
    """The counter, its till and two pendant lamps over it."""
    parts = [
        slab("counter_plinth", (cx - 1.25, cx + 1.25), (0, 0.1), (cz - 0.3, cz + 0.3), DARK),
        slab("counter_body", (cx - 1.3, cx + 1.3), (0.1, 0.95), (cz - 0.35, cz + 0.35), GREEN, 0.01),
        slab("counter_top", (cx - 1.38, cx + 1.38), (0.95, 1.0), (cz - 0.42, cz + 0.42), OAK, 0.008),
        slab("till", (cx - 1.0, cx - 0.55), (1.0, 1.1), (cz - 0.22, cz + 0.12), DARK, 0.01),
        slab("till_screen", (cx - 0.95, cx - 0.6), (1.1, 1.32), (cz - 0.2, cz - 0.15), DARK, 0.005),
        plane("till_display", 0.31, 0.18, (cx - 0.775, 1.21, cz - 0.148), DISPLAY, facing="+Z"),
        slab("rug", (cx - 1.0, cx + 1.0), (0, 0.012), (cz + 0.6, cz + 1.9), RUG),
    ]
    # Slats on the customer side.
    for i in range(6):
        x = cx - 1.1 + i * 0.44
        parts.append(slab(f"slat{i}", (x, x + 0.08), (0.18, 0.88), (cz + 0.35, cz + 0.37), SLAT, 0.004))
    for i, x in enumerate((cx - 0.7, cx + 0.7)):
        parts.append(cylinder(f"cord{i}", 0.008, 0.55, (x, 2.45, cz), DARK, segments=8))
        parts.append(cylinder(f"shade{i}", 0.2, 0.2, (x, 2.25, cz), DARK, segments=40, bevel=0.01))
        parts.append(cylinder(f"bulb{i}", 0.17, 0.01, (x, 2.245, cz), LAMP, segments=40))
    return parts


def build(layout):
    rng = random.Random(layout.get("seed", 1))
    w, d, h = 4.0, 3.0, 3.0  # half the width, half the depth, the height (scene.ts's camera keys assume them)
    add_sky(layout.get("time_of_day", "afternoon"))
    add_sun(layout["sun"]["direction"], layout["sun"]["energy"], angle=3.0)

    cx, cz = -1.7, 0.7
    fittings = counter(cx, cz)
    empty("anchor_counter", (cx + 0.45, 1.0, cz))
    # Along the back wall, left of the doorway; two by the right wall, the
    # nearer one with a free place on its third board for the parcel.
    for i, x in enumerate((-3.15, -1.65, -0.15)):
        fittings += shelf_unit(f"unit_back{i}", (x, -d), "+Z", rng)
    fittings += shelf_unit("unit_right0", (w, -2.15), "-X", rng)
    fittings += shelf_unit("unit_right1", (w, -0.6), "-X", rng, gap=(2, -0.05, 0.45))
    empty("anchor_shelf", (w - 0.25, 1.19, -0.6 + 0.2))
    # The back room, seen through the doorway: a full unit, a pallet of boxes, a ceiling light.
    back = -d - 3.0
    fittings += shelf_unit("unit_store", (2.3, back), "+Z", rng)
    fittings.append(slab("pallet", (2.9, 3.8), (0, 0.14), (-4.7, -3.8), OAK, 0.005))
    for i, (x, z, s) in enumerate([(3.1, -4.5, 0.5), (3.6, -4.5, 0.42), (3.1, -4.0, 0.46), (3.35, -4.25, 0.4)]):
        y = 0.14 if i < 3 else 0.14 + 0.5
        fittings.append(box(f"stock{i}", (s, s * 0.9, s), (x, y, z), rng.choice(CARDBOARD), bevel=0.006))
    fittings.append(plane("ceiling_light", 1.2, 0.25, (2.3, h - 0.005, -4.6), PANEL, facing="-Y"))

    groups = [join("static_room", room(w, d, h)), join("static_fittings", fittings)]
    for group in groups:
        group["lightmap_size"] = layout["lightmap_size"][group.name]
    return groups

"""Local metre coordinates, Overture categories and pedestrian access policy."""
import math
import re

from shapely import from_wkb
from shapely.ops import transform


class Projection:
    """Equirectangular projection for a single small town (not global routing)."""
    def __init__(self, bbox):
        self.west, self.south, self.east, self.north = bbox
        self.x_scale = 111320 * math.cos(math.radians((self.north + self.south) / 2))
        self.y_scale = 111132

    def point(self, lon, lat, *_):
        return ((lon - self.west) * self.x_scale, (self.north - lat) * self.y_scale)

    def geometry(self, value):
        return transform(self.point, from_wkb(value))


def name_of(row):
    return (row.get("names") or {}).get("primary") or ""


def category(row):
    name = name_of(row).lower()
    tax = row.get("taxonomy") or row.get("categories") or {}
    values = [tax.get("primary", ""), *(tax.get("hierarchy") or []), *(tax.get("alternates") or [])]
    text = " ".join(str(v) for v in values).lower()
    if re.search(r"mikv[ae][ho]|mikvah|mikveh", name):
        return "mikvah"
    if "synagogue" in text or "jewish_place_of_worship" in text or re.search(r"\b(chabad|bais medrash|beis medrash)\b", name):
        return "shul"
    if "park" in values:
        return "park"
    patterns = {
        "hotel": ("hotel", "motel", "bed_and_breakfast"),
        "grocery": ("grocery", "supermarket"),
        "bakery": ("bakery", "bagel"),
        "school": ("school", "yeshiva"),
        "park": ("public_park", "playground", "urban_park", "dog_park"),
        "pharmacy": ("pharmacy", "drugstore"),
        "train": ("train_station", "railway_station"),
        "bus": ("bus_stop", "bus_station"),
        "library": ("library",),
        "urgent": ("urgent_care",),
        "food": ("restaurant", "pizza", "deli", "cafe", "food_court"),
    }
    for cat, needles in patterns.items():
        if any(n in text for n in needles):
            return cat
    return None


def counted_by_default(cat, name):
    # Never claim certification. A conservative name heuristic is editable in the UI.
    if cat in ("grocery", "food", "bakery"):
        return bool(re.search(r"kosher|glatt|chal[ao]v|challah|shabb[ao]s", name, re.I))
    if cat == "school":
        return bool(re.search(r"yeshiva|b[ae]is ya[ak]k?ov|torah|hebrew|jewish", name, re.I))
    return True


def pedestrian_access(row):
    """Conservative access: never connect rail, motorways, private or denied ways.

    Scoped/conditional restrictions affecting pedestrians reject the entire segment.
    This deliberately sacrifices some coverage instead of routing through a closure.
    Motor-vehicle-only restrictions do not forbid walking. Grade-separated crossings
    connect only through Overture connector IDs, never geometric intersections.
    """
    if row.get("subtype") != "road" or row.get("class") in ("motorway", "trunk"):
        return False
    if row.get("class") in ("proposed", "construction"):
        return False
    for restriction in row.get("access_restrictions") or []:
        when = restriction.get("when") or {}
        modes = when.get("mode") or []
        if modes and "foot" not in modes and "pedestrian" not in modes:
            continue
        if restriction.get("access_type") in ("denied", "private", "restricted"):
            return False
    return True


def svg_path(geometry):
    polygons = [geometry] if geometry.geom_type == "Polygon" else list(geometry.geoms)
    parts = []
    for polygon in polygons:
        for ring in [polygon.exterior, *polygon.interiors]:
            coords = list(ring.coords)
            parts.append("M" + "L".join(f"{x:.1f},{y:.1f}" for x, y in coords) + "Z")
    return "".join(parts)


def address_of(row):
    addresses = row.get("addresses") or []
    if addresses:
        a = addresses[0]
        return a.get("freeform") or " ".join(filter(None, [a.get("house_number"), a.get("street")]))
    return " ".join(filter(None, [row.get("number"), row.get("street")]))

"""Pack a compiled town into the files the browser loads: a compact binary map, a places file,
building IDs and addresses (loaded after the map appears), and precomputed walks for each
category's default and full place lists.

Run after an import: python -m scripts.pack_town --town all
The browser draws the binary map with WebGL; nothing here changes routing results.
"""
import argparse
import gzip
import hashlib
import json
import math
import re
import struct
import sys
from array import array
from pathlib import Path

from backend.routing import WalkingGraph

ROOT = Path(__file__).resolve().parents[1]
MAP_MAGIC = 0x314D4354   # "TCM1"
WALK_MAGIC = 0x31574354  # "TCW1"
HOMES_MAGIC = 0x31484354  # "TCH1"
UNREACHABLE = 65535
NUMBER = re.compile(r"-?\d+(?:\.\d+)?")
# Overture rail classes. Rail draws as a thin line; subways run underground and aren't drawn.
RAIL = {"rail", "standard_gauge", "narrow_gauge", "light_rail", "tram", "monorail", "funicular"}
HIDDEN = {"subway", "water"}


def write(output, stem, kind, ext, data):
    """Name each file after its content: browsers and the CDN cache them for a year, so a changed
    file must never reuse an old name."""
    name = f"{stem}.{kind}-{hashlib.sha256(data).hexdigest()[:10]}.{ext}"
    path = output / name
    temp = path.with_suffix(path.suffix + ".partial")
    temp.write_bytes(data)
    temp.replace(path)
    path.with_name(path.name + ".gz").write_bytes(gzip.compress(data, compresslevel=9, mtime=0))
    return name


def slim_place(place):
    """The browser rebuilds each place's door from its position, so the file leaves it out,
    along with empty and default fields."""
    out = {k: v for k, v in place.items() if k != "door" and v is not None}
    if out.get("inView") is True:
        out.pop("inView")
    if out.get("guess") is False:
        out.pop("guess")
    return out


def pad4(buffer):
    while len(buffer) % 4:
        buffer.append(0)


def decimetres(value):
    return int(round(value * 10))


def rings_of(path):
    """SVG rings ("M x,y L ... Z") as point lists without the repeated closing point."""
    rings = []
    for part in path.split("M")[1:]:
        values = [float(v) for v in NUMBER.findall(part)]
        points = list(zip(values[0::2], values[1::2]))
        if len(points) > 1 and points[0] == points[-1]:
            points.pop()
        if len(points) >= 3:
            rings.append(points)
    return rings


def inside(point, ring):
    x, y = point
    result = False
    for i in range(len(ring)):
        x1, y1 = ring[i - 1]
        x2, y2 = ring[i]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            result = not result
    return result


def pack_map(city):
    """Homes as rings of int16 decimetre steps around each home's centre; roads the same way."""
    home_rings, ring_sizes, ring_holes, centres, steps = array("H"), array("H"), bytearray(), array("i"), array("h")
    for home in city["homes"]:
        cx, cy = decimetres(home["cx"]), decimetres(home["cy"])
        centres.extend((cx, cy))
        rings, outer = rings_of(home["d"]), None
        kept = 0
        for ring in rings:
            hole = outer is not None and inside(ring[0], outer)
            if not hole:
                outer = ring
            if len(ring) > 65535:
                continue
            px, py = cx, cy
            for x, y in ring:
                qx, qy = decimetres(x), decimetres(y)
                steps.extend((qx - px, qy - py))
                px, py = qx, qy
            ring_sizes.append(len(ring))
            ring_holes.append(1 if hole else 0)
            kept += 1
        home_rings.append(kept)

    road_sizes, road_kinds, road_starts, road_steps = array("H"), bytearray(), array("i"), array("h")
    for road in city["roads"]:
        if road["kind"] in HIDDEN:
            continue
        points = road["points"]
        dense = [points[0]]
        for x, y in points[1:]:
            px, py = dense[-1]
            # Long straight stretches are split so every step fits in int16 decimetres.
            parts = max(1, math.ceil(max(abs(x - px), abs(y - py)) / 3000))
            for k in range(1, parts + 1):
                dense.append((px + (x - px) * k / parts, py + (y - py) * k / parts))
        for start in range(0, len(dense) - 1, 65534):
            chunk = dense[start:start + 65535]
            road_sizes.append(len(chunk))
            road_kinds.append(2 if road["kind"] in RAIL else 0 if road["walkable"] else 1)
            qx, qy = decimetres(chunk[0][0]), decimetres(chunk[0][1])
            road_starts.extend((qx, qy))
            for x, y in chunk[1:]:
                nx, ny = decimetres(x), decimetres(y)
                road_steps.extend((nx - qx, ny - qy))
                qx, qy = nx, ny

    out = bytearray(struct.pack("<8I", MAP_MAGIC, len(city["homes"]), len(ring_sizes), len(steps) // 2,
                                len(road_sizes), len(road_steps) // 2 + len(road_sizes), 0, 0))
    for section in (centres.tobytes(), home_rings.tobytes(), ring_sizes.tobytes(), bytes(ring_holes),
                    steps.tobytes(), road_starts.tobytes(), road_sizes.tobytes(), bytes(road_kinds),
                    road_steps.tobytes()):
        out += section
        pad4(out)
    return bytes(out)


def label_anchors(roads):
    """One label per street name, placed at the middle of its longest stretch."""
    best = {}
    for road in roads:
        name, points = road.get("name"), road["points"]
        # Street names only: rail and subway lines aren't places you walk along.
        if not name or len(points) < 2 or road["kind"] in RAIL | HIDDEN:
            continue
        lengths = [math.dist(points[i], points[i + 1]) for i in range(len(points) - 1)]
        total = sum(lengths)
        entry = best.setdefault(name, [0.0, 0.0, None])
        entry[0] += total
        if total > entry[1]:
            entry[1], entry[2] = total, (points, lengths, total)
    labels = []
    for name, (sum_length, _, longest) in best.items():
        if longest is None:
            continue
        points, lengths, total = longest
        walked, half = 0.0, total / 2
        for i, step in enumerate(lengths):
            if walked + step >= half and step > 0:
                t = (half - walked) / step
                (x1, y1), (x2, y2) = points[i], points[i + 1]
                angle = math.degrees(math.atan2(y2 - y1, x2 - x1))
                if angle > 90:
                    angle -= 180
                elif angle < -90:
                    angle += 180
                labels.append([name, round(x1 + (x2 - x1) * t, 1), round(y1 + (y2 - y1) * t, 1),
                               round(angle, 1), round(sum_length)])
                break
            walked += step
    labels.sort(key=lambda label: -label[4])
    return labels


def pack_homes(homes):
    """Building IDs as 16 raw bytes each, then addresses as newline-separated UTF-8."""
    ids = b"".join(bytes.fromhex(h["sourceId"].replace("-", "")) for h in homes)
    if len(ids) != 16 * len(homes):
        raise ValueError("Building IDs must be UUIDs")
    text = "\n".join(h["addr"].replace("\n", " ") for h in homes).encode()
    return struct.pack("<4I", HOMES_MAGIC, len(homes), len(ids), len(text)) + ids + text


def pack_walks(result, place_count):
    meters = array("H", (UNREACHABLE if m < 0 else min(m, UNREACHABLE - 1) for m in result["meters"]))
    wide = place_count >= UNREACHABLE
    places = array("i" if wide else "H", (p if p >= 0 else (-1 if wide else UNREACHABLE) for p in result["places"]))
    out = bytearray(struct.pack("<4I", WALK_MAGIC, len(meters), place_count, 4 if wide else 2))
    out += meters.tobytes()
    pad4(out)
    out += places.tobytes()
    return bytes(out)


def pack_town(output, meta, city, graph_data):
    stem = f"{meta['id']}-{meta['version']}"
    for place_index, place in enumerate(city["places"]):
        if place["door"]["index"] != len(city["homes"]) + place_index:
            raise ValueError("Place doors must follow homes in order")
    map_name = write(output, stem, "map", "bin", pack_map(city))
    homes_name = write(output, stem, "homes", "bin", pack_homes(city["homes"]))
    places = {"meta": city["meta"], "world": city["world"], "places": [slim_place(p) for p in city["places"]],
              "eruv": city["eruv"], "labels": label_anchors(city["roads"]), "homes": len(city["homes"])}
    places_name = write(output, stem, "places", "json",
                        json.dumps(places, separators=(",", ":"), ensure_ascii=False).encode())
    graph = WalkingGraph(graph_data)
    walks = {}
    for cat in sorted({p["cat"] for p in city["places"]}):
        ids = [p["id"] for p in city["places"] if p["cat"] == cat]
        defaults = [p["id"] for p in city["places"] if p["cat"] == cat and p["guess"]]
        sets = {"all": ids} if sorted(defaults) == sorted(ids) else {"all": ids, "default": defaults}
        if sets.get("default") == []:
            sets.pop("default")
        for kind, chosen in sets.items():
            name = write(output, stem, f"walk-{cat}-{kind}", "bin", pack_walks(graph.nearest(chosen), len(city["places"])))
            walks.setdefault(cat, {})[kind] = name
        print(f"  walks {cat}: {', '.join(sets)}", flush=True)
    return {"mapUrl": f"/data/{map_name}", "placesUrl": f"/data/{places_name}",
            "homesUrl": f"/data/{homes_name}", "walks": walks}


def main():
    if sys.byteorder != "little":
        raise SystemExit("Packing writes little-endian arrays; run on a little-endian machine.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--town", required=True, help="Town ID from the compiled manifest, or all")
    args = parser.parse_args()
    output = ROOT / "data" / "compiled"
    manifest_path = output / "towns.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    chosen = [t for t in manifest if args.town in ("all", t["id"])]
    if not chosen:
        parser.error("Unknown town. Import it first with scripts.import_overture.")
    for meta in chosen:
        print(f"Packing {meta['id']}", flush=True)
        city = json.loads(gzip.decompress((output / (meta["dataUrl"].rsplit("/", 1)[1] + ".gz")).read_bytes()))
        graph = json.loads(gzip.decompress((output / meta["graphFile"]).read_bytes()))
        meta.update(pack_town(output, meta, city, graph))
    manifest_path.with_suffix(".partial").write_text(json.dumps(manifest, separators=(",", ":"), ensure_ascii=False),
                                                     encoding="utf-8")
    manifest_path.with_suffix(".partial").replace(manifest_path)
    (output / "towns.json.gz").write_bytes(gzip.compress(manifest_path.read_bytes(), mtime=0))


if __name__ == "__main__":
    main()

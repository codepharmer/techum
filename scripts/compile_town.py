"""Turn downloaded features into small, versioned map and routing artifacts."""
import gzip
import hashlib
import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from shapely import prepare
from shapely.geometry import box, shape as geojson_shape
from shapely.strtree import STRtree

from scripts.build_graph import make_graph
from scripts.geo import Projection, address_of, category, counted_by_default, name_of, svg_path
from scripts.pack_town import pack_town


def write_json(path, value):
    data = json.dumps(value, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()
    temp = path.with_suffix(".partial")
    temp.write_bytes(data)
    temp.replace(path)
    path.with_suffix(path.suffix + ".gz").write_bytes(gzip.compress(data, mtime=0))
    return hashlib.sha256(data).hexdigest()[:12]


def coverage_area(town, projection, width, height):
    """Optional official boundaries keep large cities from including adjacent boroughs."""
    if not town.get("boundaryFile"):
        return box(0, 0, width, height)
    path = Path(__file__).resolve().parents[1] / town["boundaryFile"]
    boundary = json.loads(path.read_text(encoding="utf-8"))
    return projection.geometry(geojson_shape(boundary["geometry"]).wkb)


def compile_town(town, release, rows, output):
    print(f"Compiling {town['id']}", flush=True)
    output.mkdir(parents=True, exist_ok=True)
    projection = Projection(town["bbox"])
    width, height = projection.point(town["bbox"][2], town["bbox"][1])
    visible = coverage_area(town, projection, width, height)
    prepare(visible)
    nearby = visible.buffer(2000) if town.get("boundaryFile") else None
    if nearby is not None:
        prepare(nearby)
    homes, places, entities = [], [], []

    addresses = [(projection.geometry(r["geometry"]), address_of(r)) for r in rows["address"]]
    address_tree = STRtree([p for p, _ in addresses]) if addresses else None
    for row in sorted(rows["building"], key=lambda r: r["id"]):
        if row.get("class") not in (None, "residential"):
            continue
        shape = projection.geometry(row["geometry"])
        if shape.geom_type not in ("Polygon", "MultiPolygon") or shape.is_empty or shape.area < 25:
            continue
        point = shape.representative_point()
        if not visible.covers(point):
            continue
        address = ""
        if address_tree is not None:
            matches = address_tree.query(shape, predicate="intersects")
            if len(matches):
                address = addresses[int(matches[0])][1]
        x0, y0, x1, y1 = shape.bounds
        key = "h:" + row["id"]
        index = len(homes)
        homes.append({"id": index, "sourceId": row["id"], "x": round(x0, 1), "y": round(y0, 1),
                      "w": round(x1 - x0, 1), "h": round(y1 - y0, 1),
                      "cx": round(point.x, 1), "cy": round(point.y, 1),
                      "door": {"index": index, "key": key}, "addr": address,
                      "inEruv": None, "d": svg_path(shape),
                      "classification": row.get("class") or "unknown"})
        entities.append({"key": key, "x": point.x, "y": point.y})

    for row in sorted(rows["place"], key=lambda r: r["id"]):
        name = name_of(row)
        cat = category(row)
        if not cat or not name or row.get("operating_status") in ("permanently_closed", "closed"):
            continue
        point = projection.geometry(row["geometry"]).representative_point()
        if nearby is not None and not nearby.covers(point):
            continue
        websites = row.get("websites") or []
        web = next((w for w in websites if w.startswith(("https://", "http://"))), None)
        phones = row.get("phones") or []
        index = len(entities)
        places.append({"id": row["id"], "cat": cat, "name": name,
                       "guess": counted_by_default(cat, name), "door": {"index": index, "key": "p:" + row["id"]},
                       "x": round(point.x, 1), "y": round(point.y, 1),
                       "addr": address_of(row) or "Address not provided", "phone": phones[0] if phones else None,
                       "web": web, "kind": "Place to stay" if cat == "hotel" else None,
                       "inView": visible.covers(point)})
        entities.append({"key": "p:" + row["id"], "x": point.x, "y": point.y})

    graph, roads = make_graph(rows["segment"], projection, entities)
    for home, entity in zip(homes, entities):
        if not home["addr"]:
            home["addr"] = "Building near " + (entity.get("nearStreet") or "unnamed road")
    if not homes or not any(p["cat"] == "shul" for p in places):
        raise ValueError("No buildings or shuls found; check the source schema and coverage")
    timestamp = datetime.now(timezone.utc).isoformat()
    meta = {**town, "release": release, "importedAt": timestamp, "homes": len(homes),
            "places": len(places), "categories": dict(Counter(p["cat"] for p in places)),
            "eruv": {"status": "unknown", "source": None},
            "routing": "Pedestrian street network; estimated building access up to 100 m. No accessibility guarantee."}
    city = {"meta": meta, "world": {"w": round(width), "h": round(height)}, "homes": homes,
            "places": places, "roads": roads, "eruv": []}
    graph["entityKeys"] = [entity["key"] for entity in entities]
    graph["placeIds"] = [place["id"] for place in places]
    # Versioned URLs let active clients keep a consistent map while a new import is published.
    version = hashlib.sha256(json.dumps(city, sort_keys=True).encode()).hexdigest()[:12]
    stem = f"{town['id']}-{version}"
    meta["version"] = version
    meta["dataUrl"] = f"/data/{stem}.json"
    meta["graphFile"] = f"{stem}.graph.json.gz"
    meta["searchFile"] = f"{stem}.search.json.gz"
    write_json(output / f"{stem}.json", city)
    write_json(output / f"{stem}.graph.json", graph)
    write_json(output / f"{stem}.search.json", {
        "homes": [{"sourceId": h["sourceId"], "addr": h["addr"]} for h in homes],
        "places": [{"id": p["id"], "name": p["name"], "addr": p["addr"]} for p in places],
    })
    # The browser loads these compact files: binary map, places, addresses and precomputed walks.
    meta.update(pack_town(output, meta, city, graph))
    manifest_path = output / "towns.json"
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else []
    manifest = [t for t in manifest if t["id"] != town["id"]] + [meta]
    manifest.sort(key=lambda t: t["name"])
    write_json(manifest_path, manifest)
    print(f"Ready: {len(homes):,} buildings, {len(places):,} places, {len(graph['edges']):,} walking edges", flush=True)
    print(json.dumps(meta["categories"], sort_keys=True), flush=True)

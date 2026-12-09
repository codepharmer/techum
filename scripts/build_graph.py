"""Build a pedestrian graph using Overture connectors and exact edge projections."""

from shapely.geometry import Point
from shapely.ops import substring
from shapely.strtree import STRtree

from scripts.geo import name_of, pedestrian_access


def make_graph(segments, projection, entities):
    nodes, edges, roads = [], [], []
    connectors = {}

    def node(point, key=None):
        if key is not None and key in connectors:
            return connectors[key]
        index = len(nodes)
        nodes.append([round(point.x, 2), round(point.y, 2)])
        if key is not None:
            connectors[key] = index
        return index

    for row in segments:
        line = projection.geometry(row["geometry"])
        if line.geom_type != "LineString" or line.length < .1:
            continue
        walkable = pedestrian_access(row)
        points = [[round(x, 1), round(y, 1)] for x, y in line.coords]
        roads.append({"id": row["id"], "name": name_of(row), "points": points,
                      "kind": row.get("class") or row.get("subtype"), "walkable": walkable})
        if not walkable:
            continue
        ends = sorted(row.get("connectors") or [], key=lambda c: c["at"])
        for first, last in zip(ends, ends[1:]):
            start, end = first["at"] * line.length, last["at"] * line.length
            if end - start < .01:
                continue
            shape = substring(line, start, end)
            a = node(Point(shape.coords[0]), first["connector_id"])
            b = node(Point(shape.coords[-1]), last["connector_id"])
            edges.append({"a": a, "b": b, "shape": shape, "name": name_of(row)})
    if not edges:
        raise ValueError("No walking edges found; refusing to publish an empty graph")

    # Attach to the closest point along a real road, not an intersection or a grid.
    # All attachment points split their edge so routes along one block stay direct.
    tree = STRtree([e["shape"] for e in edges])
    attachments = {}
    origins = {}
    for entity in entities:
        point = Point(entity["x"], entity["y"])
        edge_id = int(tree.nearest(point))
        edge = edges[edge_id]
        along = edge["shape"].project(point)
        snap = edge["shape"].interpolate(along)
        offset = point.distance(snap)
        entity["nearStreet"] = edge["name"]
        # Far-away buildings cannot be assumed to have pedestrian access.
        if offset > 100:
            origins[entity["key"]] = {"node": -1, "offset": 0, "point": [point.x, point.y]}
            continue
        if along < .01:
            idx = edge["a"]
        elif edge["shape"].length - along < .01:
            idx = edge["b"]
        else:
            idx = node(snap)
            attachments.setdefault(edge_id, []).append((along, idx))
        origins[entity["key"]] = {"node": idx, "offset": round(offset, 2),
                                  "point": [round(point.x, 2), round(point.y, 2)]}

    split_edges = []
    for edge_id, edge in enumerate(edges):
        breaks = [(0, edge["a"]), *sorted(attachments.get(edge_id, [])),
                  (edge["shape"].length, edge["b"])]
        for (start, a), (end, b) in zip(breaks, breaks[1:]):
            if a == b:
                continue
            if end - start < .01:
                points = [nodes[a], nodes[b]]
            else:
                shape = substring(edge["shape"], start, end)
                points = [[round(x, 2), round(y, 2)] for x, y in shape.coords]
            split_edges.append([a, b, max(.01, round(end - start, 3)), points])
    return {"nodes": nodes, "edges": split_edges, "origins": origins}, roads

import json
from pathlib import Path

from shapely.geometry import Point

from scripts.compile_town import coverage_area
from scripts.geo import Projection


def test_brooklyn_uses_its_borough_boundary():
    root = Path(__file__).resolve().parents[1]
    towns = json.loads((root / "config/towns.json").read_text())
    town = next(t for t in towns if t["id"] == "brooklyn-ny")
    projection = Projection(town["bbox"])
    width, height = projection.point(town["bbox"][2], town["bbox"][1])
    coverage = coverage_area(town, projection, width, height)
    for lon, lat in [(-73.99, 40.63), (-73.942, 40.668), (-73.959, 40.708), (-73.957, 40.635)]:
        assert coverage.covers(Point(projection.point(lon, lat)))
    # Adjacent boroughs must not appear as Brooklyn building-search results.
    for lon, lat in [(-73.99, 40.75), (-73.906, 40.727), (-74.08, 40.64)]:
        assert not coverage.covers(Point(projection.point(lon, lat)))


def test_rectangular_town_coverage_is_preserved():
    town = {"bbox": [0, 0, .01, .01]}
    projection = Projection(town["bbox"])
    coverage = coverage_area(town, projection, 100, 200)
    assert coverage.covers(Point(50, 100))
    assert not coverage.covers(Point(101, 100))

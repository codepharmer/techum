import pytest

from backend.routing import WalkingGraph
from scripts.build_graph import make_graph
from scripts.geo import Projection, category, pedestrian_access
from shapely.geometry import LineString


@pytest.fixture
def graph_data():
    return {"nodes": [[0, 0], [100, 0], [200, 0], [200, 100]],
        "edges": [[0, 1, 100, [[0, 0], [100, 0]]], [1, 2, 100, [[100, 0], [200, 0]]]],
        "origins": {"h:a": {"node": 0, "offset": 10, "point": [0, 10]},
                    "p:b": {"node": 2, "offset": 5, "point": [200, 5]},
                    "p:c": {"node": 1, "offset": 3, "point": [100, 3]},
                    "h:isolated": {"node": 3, "offset": 0, "point": [200, 100]}},
        "entityKeys": ["h:a", "h:isolated", "p:b", "p:c"], "placeIds": ["b", "c"]}


def test_route_follows_network_and_includes_access(graph_data):
    graph = WalkingGraph(graph_data)
    result = graph.route("h:a", "p:b")
    assert result["meters"] == 215
    assert result["points"][0] == [0, 10]
    assert result["points"][-1] == [200, 5]
    assert [100, 0] in result["points"]
    assert graph.route("p:b", "h:a")["meters"] == 215
    assert graph.route("h:isolated", "p:b") is None


def test_multisource_matches_individual_routes(graph_data):
    graph = WalkingGraph(graph_data)
    result = graph.nearest(["b", "c"])
    assert result["meters"] == [113, -1, 0, 0]
    assert result["places"] == [1, -1, 0, 1]
    assert graph.nearest([])["meters"] == [-1] * 4
    assert graph.nearest(["b"])["meters"][0] == graph.route("h:a", "p:b")["meters"]


def test_walk_access_is_conservative():
    base = {"subtype": "road", "class": "residential"}
    assert pedestrian_access(base)
    assert not pedestrian_access({**base, "class": "motorway"})
    assert not pedestrian_access({**base, "subtype": "rail"})
    assert not pedestrian_access({**base, "access_restrictions": [{"access_type": "denied"}]})
    assert pedestrian_access({**base, "access_restrictions": [{"access_type": "denied", "when": {"mode": ["motor_vehicle"]}}]})
    assert not pedestrian_access({**base, "access_restrictions": [{"access_type": "denied", "when": {"mode": ["foot"], "during": "Mo-Fr"}}]})


def test_same_block_uses_edge_projection_not_intersection_detour():
    projection = Projection([0, 0, .01, .01])
    line = LineString([(0, .01), (.01, .01)])
    segment = {"id": "street", "subtype": "road", "class": "residential", "geometry": line.wkb,
        "connectors": [{"at": 0, "connector_id": "a"}, {"at": 1, "connector_id": "b"}]}
    graph, _ = make_graph([segment], projection,
        [{"key": "h:a", "x": 400, "y": 10}, {"key": "p:b", "x": 500, "y": 10}])
    assert WalkingGraph(graph).route("h:a", "p:b")["meters"] == 120


def test_crossing_without_connector_is_not_an_intersection():
    projection = Projection([0, 0, .01, .01])
    def segment(identifier, coords):
        return {"id": identifier, "subtype": "road", "class": "residential",
            "geometry": LineString(coords).wkb, "connectors": [
                {"at": 0, "connector_id": identifier + "0"}, {"at": 1, "connector_id": identifier + "1"}]}
    graph, _ = make_graph([segment("bridge", [(0, .005), (.01, .005)]),
                          segment("underpass", [(.005, 0), (.005, .01)])], projection,
        [{"key": "h:a", "x": 100, "y": 550}, {"key": "p:b", "x": 550, "y": 100}])
    assert WalkingGraph(graph).route("h:a", "p:b") is None


def test_current_overture_taxonomy():
    assert category({"taxonomy": {"primary": "jewish_place_of_worship"}}) == "shul"
    assert category({"taxonomy": {"primary": "parking_lot"}}) is None
    assert category({"taxonomy": {"primary": "park"}}) == "park"
    assert category({"taxonomy": {"primary": "christian_place_of_worship"}}) is None

import struct

from scripts.pack_town import HOMES_MAGIC, MAP_MAGIC, WALK_MAGIC, label_anchors, pack_homes, pack_map, pack_walks

SQUARE_WITH_HOLE = "M0.0,0.0L10.0,0.0L10.0,10.0L0.0,10.0L0.0,0.0ZM3.0,3.0L6.0,3.0L6.0,6.0L3.0,6.0L3.0,3.0Z"


def city():
    return {
        "homes": [
            {"sourceId": "00000000-0000-4000-8000-000000000001", "addr": "1 Main St", "cx": 1.0, "cy": 1.0,
             "d": SQUARE_WITH_HOLE},
            {"sourceId": "00000000-0000-4000-8000-000000000002", "addr": "", "cx": 20.0, "cy": 5.0,
             "d": "M18.0,4.0L22.0,4.0L20.0,7.0L18.0,4.0Z"},
        ],
        "roads": [
            {"name": "Main St", "kind": "residential", "walkable": True, "points": [[0, 0], [100, 0], [100, 50]]},
            {"name": "Rail", "kind": "rail", "walkable": False, "points": [[0, 0], [5000, 0]]},
        ],
    }


def test_map_header_rings_holes_and_long_road_steps():
    data = pack_map(city())
    magic, homes, rings, vertices, roads, road_points, _, _ = struct.unpack_from("<8I", data)
    assert magic == MAP_MAGIC and homes == 2 and rings == 3
    assert vertices == 4 + 4 + 3  # closing points are dropped
    # The 5 km rail stretch is split so every step fits in int16 decimetres.
    assert roads == 2 and road_points == 3 + 3
    offset = 32 + homes * 8
    assert struct.unpack_from("<2H", data, offset) == (2, 1)
    holes_at = (offset + 4 + 3) // 4 * 4 + ((rings * 2 + 3) // 4 * 4)
    assert data[holes_at:holes_at + 3] == bytes([0, 1, 0])


def test_walks_round_trip_unreachable_and_far():
    data = pack_walks({"meters": [0, 120, -1, 70000], "places": [0, 1, -1, 1]}, 2)
    magic, count, places, width = struct.unpack_from("<4I", data)
    assert (magic, count, places, width) == (WALK_MAGIC, 4, 2, 2)
    assert struct.unpack_from("<4H", data, 16) == (0, 120, 65535, 65534)
    assert struct.unpack_from("<4H", data, 24) == (0, 1, 65535, 1)


def test_homes_ids_and_addresses():
    data = pack_homes(city()["homes"])
    magic, count, id_bytes, text_bytes = struct.unpack_from("<4I", data)
    assert (magic, count, id_bytes) == (HOMES_MAGIC, 2, 32)
    assert data[16:32].hex() == "00000000000040008000000000000001"
    assert data[48:48 + text_bytes].decode().split("\n") == ["1 Main St", ""]


def test_labels_sit_on_the_longest_stretch_and_skip_rail():
    roads = city()["roads"] + [{"name": "IND Line", "kind": "subway", "walkable": False, "points": [[0, 9], [900, 9]]}]
    assert label_anchors(roads) == [["Main St", 75.0, 0.0, 0.0, 150]]


def test_subways_are_not_drawn():
    town = city()
    town["roads"].append({"name": "IND Line", "kind": "subway", "walkable": False, "points": [[0, 9], [900, 9]]})
    assert struct.unpack_from("<8I", pack_map(town))[4] == 2

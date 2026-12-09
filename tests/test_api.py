import json

import pytest
from fastapi.testclient import TestClient

from backend import datasets, storage
from backend.app import app, nearest_cached
from backend.routing import WalkingGraph
from test_routing import graph_data


@pytest.fixture
def client(tmp_path, monkeypatch, graph_data):
    monkeypatch.delenv("STATE_TABLE", raising=False)
    monkeypatch.setenv("TECHUM_DB", str(tmp_path / "test.sqlite"))
    meta = {"id": "test-town", "name": "Test town", "version": "0123456789ab", "graphFile": "test.graph.json.gz"}
    monkeypatch.setattr(datasets, "towns", lambda: [meta])
    monkeypatch.setattr(datasets, "graph", lambda _: WalkingGraph(graph_data))
    nearest_cached.cache_clear()
    return TestClient(app)


def auth(client):
    result = client.post("/api/sessions")
    assert result.status_code == 201
    return {"Authorization": "Bearer " + result.json()["token"]}


def search_body():
    return {"town": "test-town", "mode": "home", "pace": "kids", "needs": [{"id": "shul", "min": 10}],
            "counted": {"b": True}, "selection": {"kind": "home", "id": "a"}}


def test_private_state_isolated_and_versioned(client):
    alice, bob = auth(client), auth(client)
    body = {"version": 0, "saved": ["h:a"], "search": search_body()}
    assert client.put("/api/state/test-town", json=body).status_code == 401
    assert client.put("/api/state/test-town", json=body, headers=alice).json() == {"version": 1}
    assert client.get("/api/state/test-town", headers=alice).json()["saved"] == ["h:a"]
    assert client.get("/api/state/test-town", headers=bob).json()["saved"] == []
    assert client.put("/api/state/test-town", json=body, headers=alice).status_code == 409
    body["version"] = 1
    body["saved"] = ["h:unknown"]
    assert client.put("/api/state/test-town", json=body, headers=alice).status_code == 422


def test_share_snapshot_and_expiration(client):
    headers = auth(client)
    result = client.post("/api/shares", json=search_body(), headers=headers)
    assert result.status_code == 201
    share_id = result.json()["id"]
    assert client.get(f"/api/shares/{share_id}").json() == search_body()
    storage.put("share:" + share_id, search_body(), -1)
    assert client.get(f"/api/shares/{share_id}").status_code == 404


def test_reports_persist_and_are_not_public(client):
    result = client.post("/api/reports", json={"town": "test-town", "cat": "shul", "name": "Example shul", "address": "123 Test Street"}, headers=auth(client))
    assert result.status_code == 201
    assert storage.get("report:" + result.json()["id"])[0]["status"] == "pending"
    assert client.get("/api/reports").status_code == 405


def test_analysis_version_and_invalid_ids(client):
    body = {"version": "0123456789ab", "groups": {"shul": ["b", "c"]}}
    result = client.post("/api/towns/test-town/analysis", json=body)
    assert result.json()["groups"]["shul"]["meters"] == [113, -1, 0, 0]
    body["version"] = "aaaaaaaaaaaa"
    assert client.post("/api/towns/test-town/analysis", json=body).status_code == 409
    body["version"] = "0123456789ab"
    body["groups"]["shul"] = ["missing"]
    assert client.post("/api/towns/test-town/analysis", json=body).status_code == 422


def test_route_and_input_limits(client):
    params = {"source": "h:a", "target": "p:b", "version": "0123456789ab"}
    assert client.get("/api/towns/test-town/route", params=params).json()["meters"] == 215
    params["source"] = "h:isolated"
    assert client.get("/api/towns/test-town/route", params=params).status_code == 404
    assert client.post("/api/shares", content='x' * 160001).status_code == 413
    assert client.get("/api/state/no-town", headers=auth(client)).status_code == 404


def test_shared_rate_counter(client):
    assert storage.take_rate_limit("test", 2)
    assert storage.take_rate_limit("test", 2)
    assert not storage.take_rate_limit("test", 2)


def test_category_defaults_survive_sharing_and_reject_unknown_categories(client):
    body = search_body()
    body["counted"] = {"cat:food": True, "cat:school": False, "b": False}
    headers = auth(client)
    result = client.post("/api/shares", json=body, headers=headers)
    assert result.status_code == 201
    assert client.get(result.json()["path"].replace("/?share=", "/api/shares/")).json() == body
    body["counted"] = {"cat:unknown": True}
    assert client.post("/api/shares", json=body, headers=headers).status_code == 422


def test_borough_analysis_bounds_response_size(client, monkeypatch):
    meta = {**datasets.towns()[0], "homes": 255_000}
    monkeypatch.setattr(datasets, "towns", lambda: [meta])
    body = {"version": meta["version"], "groups": {"shul": ["b"], "food": ["c"]}}
    assert client.post("/api/towns/test-town/analysis", json=body).status_code == 422
    # A borough category can exceed the old 3,000-place/request-body limits.
    body["groups"] = {"food": ["b"] * 16_000}
    encoded = json.dumps(body, indent=10)
    assert len(encoded) > 160_000
    result = client.post("/api/towns/test-town/analysis", content=encoded, headers={"Content-Type": "application/json"})
    assert result.status_code == 200
    assert result.json()["groups"]["food"]["meters"][2] == 0
    assert client.post("/api/towns/test-town/analysis", content="x" * 2_000_001).status_code == 413


def test_search_uses_compact_index(client, monkeypatch):
    monkeypatch.setattr(datasets, "get_search_data", lambda _: {
        "homes": [{"sourceId": "home", "addr": "770 Eastern Parkway"}],
        "places": [{"id": "place", "name": "Example", "addr": "771 Eastern Parkway"}],
    })
    result = client.get("/api/towns/test-town/search", params={"q": "Eastern Parkway"})
    assert [(r["kind"], r["id"]) for r in result.json()] == [("place", "place"), ("home", "home")]


def test_batch_routes_match_single_routes(client):
    params = {"source": "h:a", "targets": "p:b,p:b", "version": "0123456789ab"}
    result = client.get("/api/towns/test-town/routes", params=params)
    assert result.status_code == 200
    single = client.get("/api/towns/test-town/route", params={"source": "h:a", "target": "p:b", "version": "0123456789ab"})
    assert [r["meters"] for r in result.json()["routes"]] == [single.json()["meters"]] * 2
    assert client.get("/api/towns/test-town/routes", params={**params, "targets": "p:nope"}).status_code == 404
    assert client.get("/api/towns/test-town/routes", params={**params, "version": "stale"}).status_code == 409
    assert client.get("/api/towns/test-town/routes", params={**params, "targets": ""}).status_code == 422

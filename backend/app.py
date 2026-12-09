"""Techum HTTP API. Run locally with: uvicorn backend.app:app --port 8000."""
import hashlib
import os
import re
import secrets
from functools import lru_cache

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from mangum import Mangum
from starlette.middleware.gzip import GZipMiddleware

from backend import datasets, storage
from backend.models import AnalysisRequest, CATEGORY_OVERRIDES, Report, SavedState, Search

app = FastAPI(title="Techum API", version="1.0.0", docs_url="/api/docs", openapi_url="/api/openapi.json")
app.add_middleware(GZipMiddleware, minimum_size=1000)


@app.middleware("http")
async def guard(request: Request, call_next):
    # Limit before parsing JSON, including chunked bodies.
    if request.method in ("POST", "PUT", "PATCH"):
        body = await request.body()
        limit = 2_000_000 if request.url.path.endswith("/analysis") else 160_000
        if len(body) > limit:
            return JSONResponse({"detail": "Request too large"}, status_code=413)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Cache-Control"] = "no-store"
    return response


def write_limit(request: Request):
    # API Gateway overwrites this header at the integration with its observed IP.
    ip = request.headers.get("x-techum-client-ip") if os.environ.get("STATE_TABLE") else None
    ip = ip or (request.client.host if request.client else "local")
    key = hashlib.sha256(ip.encode()).hexdigest()[:32]
    if not storage.take_rate_limit(key, 60):
        raise HTTPException(429, "Too many changes. Please wait a minute.", headers={"Retry-After": "60"})


def session(authorization: str = Header(default="")):
    if not re.fullmatch(r"Bearer [A-Za-z0-9_-]{43}", authorization):
        raise HTTPException(401, "A private session token is required")
    digest = hashlib.sha256(authorization[7:].encode()).hexdigest()
    if not storage.get("session:" + digest):
        raise HTTPException(401, "Session expired. Start a new session.")
    return digest


def require_town(town_id):
    meta = datasets.town(town_id)
    if meta is None:
        raise HTTPException(404, "This town has not been imported")
    return meta


def validate_search(search):
    meta = require_town(search.town)
    graph = datasets.graph(meta["graphFile"])
    if any(p not in CATEGORY_OVERRIDES and "p:" + p not in graph.data["origins"] for p in search.counted):
        raise HTTPException(422, "A selected place is not in this town")
    if search.selection:
        prefix = "h:" if search.selection.kind == "home" else "p:"
        if prefix + search.selection.id not in graph.data["origins"]:
            raise HTTPException(422, "Selected location is not in this town")
    return graph


@app.get("/api/health")
def health():
    return {"status": "ok", "towns": len(datasets.towns())}


@app.get("/api/towns")
def list_towns():
    return [{k: v for k, v in t.items() if k != "graphFile"} for t in datasets.towns()]


@lru_cache(maxsize=24)
def nearest_cached(graph_file, ids):
    return datasets.graph(graph_file).nearest(ids)


@app.post("/api/towns/{town_id}/analysis")
def analyze(town_id: str, body: AnalysisRequest):
    meta = require_town(town_id)
    if body.version != meta["version"]:
        raise HTTPException(409, "Town data changed. Reload the map to continue.")
    # Bound both response size and execution time on the serverless deployment.
    if meta.get("homes", 0) > 50_000 and len(body.groups) > 1:
        raise HTTPException(422, "Request one analysis group at a time for this town")
    graph = datasets.graph(meta["graphFile"])
    if any("p:" + p not in graph.data["origins"] for group in body.groups.values() for p in group):
        raise HTTPException(422, "Unknown counted place")
    return JSONResponse({"version": meta["version"], "groups": {
        cat: nearest_cached(meta["graphFile"], tuple(sorted(set(ids))))
        for cat, ids in body.groups.items()}})


@app.get("/api/towns/{town_id}/route")
def route(town_id: str, source: str = Query(max_length=100), target: str = Query(max_length=100),
          version: str = Query(max_length=12)):
    meta = require_town(town_id)
    if meta["version"] != version:
        raise HTTPException(409, "Town data changed. Reload the map.")
    try:
        result = datasets.graph(meta["graphFile"]).route(source, target)
    except KeyError:
        raise HTTPException(404, "Location not found")
    if result is None:
        raise HTTPException(404, "No connected pedestrian route in the imported area")
    return result


@app.get("/api/towns/{town_id}/routes")
def routes(town_id: str, source: str = Query(max_length=100), targets: str = Query(max_length=2100),
           version: str = Query(max_length=12)):
    """All walk lines for one tapped home in one call, so they come from one warm copy of the graph."""
    meta = require_town(town_id)
    if meta["version"] != version:
        raise HTTPException(409, "Town data changed. Reload the map.")
    keys = [key for key in targets.split(",") if key]
    if not 1 <= len(keys) <= 20:
        raise HTTPException(422, "Choose between one and twenty destinations")
    try:
        return {"routes": datasets.graph(meta["graphFile"]).routes(source, keys)}
    except KeyError:
        raise HTTPException(404, "Location not found")


@app.get("/api/towns/{town_id}/search")
def search(town_id: str, q: str = Query(min_length=2, max_length=120)):
    data = datasets.get_search_data(require_town(town_id))
    text = q.casefold().strip()
    results = [{"kind": "place", "id": p["id"], "title": p["name"], "address": p["addr"]}
               for p in data["places"] if text in (p["name"] + " " + p["addr"]).casefold()][:10]
    results += [{"kind": "home", "id": h["sourceId"], "title": h["addr"], "address": h["addr"]}
                for h in data["homes"] if text in h["addr"].casefold()][:10 - len(results)]
    return results


@app.post("/api/sessions", dependencies=[Depends(write_limit)], status_code=201)
def create_session():
    token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(token.encode()).hexdigest()
    storage.put("session:" + digest, {}, 365 * 86400)
    return {"token": token}


@app.get("/api/state/{town_id}")
def get_state(town_id: str, owner=Depends(session)):
    require_town(town_id)
    value = storage.get(f"state:{owner}:{town_id}")
    return {**value[0], "version": value[1]} if value else {"version": 0, "saved": [], "search": None}


@app.put("/api/state/{town_id}", dependencies=[Depends(write_limit)])
def save_state(town_id: str, body: SavedState, owner=Depends(session)):
    if town_id != body.search.town:
        raise HTTPException(422, "Town does not match saved search")
    graph = validate_search(body.search)
    if any(key not in graph.data["origins"] for key in body.saved):
        raise HTTPException(422, "Saved location is not in this town")
    try:
        version = storage.put(f"state:{owner}:{town_id}", body.model_dump(exclude={"version"}),
                              365 * 86400, expected=body.version)
    except storage.Conflict:
        raise HTTPException(409, "This search changed in another tab. Reload before saving.")
    return {"version": version}


@app.post("/api/shares", dependencies=[Depends(write_limit)], status_code=201)
def create_share(body: Search, owner=Depends(session)):
    validate_search(body)
    share_id = secrets.token_urlsafe(16)
    storage.put("share:" + share_id, body.model_dump(), 90 * 86400, expected=0)
    return {"id": share_id, "path": f"/?share={share_id}", "expiresInDays": 90}


@app.get("/api/shares/{share_id}")
def get_share(share_id: str):
    if not re.fullmatch(r"[A-Za-z0-9_-]{22}", share_id):
        raise HTTPException(404, "Share link not found")
    value = storage.get("share:" + share_id)
    if not value:
        raise HTTPException(404, "Share link expired or not found")
    return value[0]


@app.post("/api/reports", dependencies=[Depends(write_limit)], status_code=201)
def report(body: Report, owner=Depends(session)):
    require_town(body.town)
    if body.cat == "eruv":
        raise HTTPException(422, "Use a place category for this report")
    report_id = secrets.token_urlsafe(16)
    storage.put("report:" + report_id, {**body.model_dump(), "status": "pending", "owner": owner}, 365 * 86400)
    return {"id": report_id, "status": "pending"}


if not os.environ.get("DATA_BUCKET"):
    app.mount("/data", StaticFiles(directory=datasets.DATA_DIR, check_dir=False), name="data")

handler = Mangum(app, lifespan="off")
